import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SyncRunResult } from "../sync/contracts";
import { Database } from "../db/sqlite";
import type { AppContext } from "./app-context-types";
import { startSyncCompletion, stopSyncForShutdown } from "./server-sync";

// A server closed during its first import (collection, then import) starts no further run, uses no closed
// database and exits by itself; the next start finishes the import from what was kept.
type Phase = "collection" | "between" | "import" | "resume";
interface Report { activeAtClose: boolean; rows: number }
const FILES = 20, LINES = 20, EXIT_LIMIT_MS = 90_000;
const module = (relative: string) => JSON.stringify(path.join(import.meta.dir, relative));

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-shutdown-"));
  const sessions = path.join(root, "profile", ".claude", "projects", "demo");
  for (const dir of ["config", "archive", "state", "profile/AppData/Roaming", "profile/AppData/Local"]) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(root, "config", "accounts.json"), JSON.stringify({ version: 2, subscriptions: [], sources: [] }));
  const finished = new Date(Date.now() - 86_400_000);
  for (let file = 0; file < FILES; file++) {
    const target = path.join(sessions, `session-${file}.jsonl`);
    fs.writeFileSync(target, Array.from({ length: LINES }, (_, line) => JSON.stringify({ type: "assistant", sessionId: `session-${file}`,
      timestamp: new Date(Date.UTC(2026, 9, 1) + (file * LINES + line) * 60_000).toISOString(),
      message: { id: `msg_${file}_${line}`, model: "claude-sonnet-4-5", usage: { input_tokens: 100 + line, output_tokens: 10 } } }) + "\n").join(""));
    // A file written moments ago is still growing and waits for a later run.
    fs.utimesSync(target, finished, finished);
  }
  return root;
}

async function run(root: string, phase: Phase): Promise<Report> {
  const script = path.join(root, `${phase}.ts`), database = path.join(root, "atlas.sqlite");
  // No process.exit(): the closed server must let the process end.
  fs.writeFileSync(script, `
    const { ensureArchiveIdentity } = await import(${module("../sync/archive-inventory.ts")});
    const { initializeOnboarding, readOnboarding, saveOnboarding } = await import(${module("../config/onboarding.ts")});
    const { startServer } = await import(${module("api.ts")});
    const sync = await import(${module("server-sync.ts")});
    const database = ${JSON.stringify(database)}, phase = ${JSON.stringify(phase)};
    ensureArchiveIdentity(${JSON.stringify(path.join(root, "archive"))});
    // Only an installation that already agreed to local history starts with both runs.
    initializeOnboarding(database, false);
    saveOnboarding(database, { ...readOnboarding(database), required: false, confirmedAt: new Date().toISOString(),
      access: { localHistory: true, accountLimits: false, cloudHistory: false, prices: false } });
    const running = startServer(0, database);
    const until = async ready => { while (!await ready()) await Bun.sleep(5); };
    const count = table => running.ctx.sqlite.query("SELECT count(*) AS n FROM " + table).get().n;
    if (phase === "collection") await until(() => count("sync_runs") === 1);
    if (phase === "between") await sync.activeSyncCompletion;
    if (phase === "import") await until(() => count("sync_runs") === 2);
    if (phase === "resume") await until(async () => {
      const state = await (await fetch("http://127.0.0.1:" + running.server.port + "/api/sync")).json();
      if (state.bootstrap.stage === "complete" && state.bootstrap.ok === false) throw new Error(JSON.stringify(state.bootstrap));
      return state.bootstrap.ok === true && !state.running;
    });
    const report = { activeAtClose: !!sync.activeSyncCompletion, rows: phase === "resume" ? count("claude_events") : 0 };
    void running.close();
    console.log("REPORT" + JSON.stringify(report));`);
  const profile = path.join(root, "profile");
  const child = Bun.spawn([process.execPath, script], {
    env: { ...process.env, TOKENATLAS_CONFIG: path.join(root, "config"), TOKENATLAS_ARCHIVE: path.join(root, "archive"),
      TOKENATLAS_LOCAL_STATE: path.join(root, "state"), TOKENATLAS_SYNC_MINUTES: "0", TOKENATLAS_PROBE_MINUTES: "0",
      TOKENATLAS_GEMINI_MINUTES: "0", TOKENATLAS_CLOUD_MINUTES: "0", TOKENATLAS_CONFIRM_LOCATIONS: "0",
      USERPROFILE: profile, HOME: profile, APPDATA: path.join(profile, "AppData", "Roaming"),
      LOCALAPPDATA: path.join(profile, "AppData", "Local"), CODEX_HOME: "", CLAUDE_CONFIG_DIR: "", GROK_HOME: "", OneDrive: "" },
    stdout: "pipe", stderr: "pipe",
  });
  let alive = false;
  const limit = setTimeout(() => { alive = true; child.kill(); }, EXIT_LIMIT_MS);
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  clearTimeout(limit);
  if (alive || code !== 0) throw new Error(`${phase}: ${alive ? "still running" : `exited ${code}`}: ${stderr.slice(-3000)}${stdout.slice(-1000)}`);
  expect(stderr).not.toContain("closed database");
  return JSON.parse(stdout.match(/^REPORT(.*)$/m)![1]!);
}

const recordedRuns = (root: string): number => {
  const db = new Database(path.join(root, "atlas.sqlite"), { readonly: true });
  try { return (db.query("SELECT count(*) AS n FROM sync_runs").get() as { n: number }).n; } finally { db.close(); }
};

test.concurrent.each([["collection", 1], ["between", 1], ["import", 2]] as const)(
  "closing the server during the first import (%s) exits cleanly and the next start completes it", async (phase, runs) => {
    const root = fixture();
    try {
      const closed = await run(root, phase);
      expect(closed.activeAtClose).toBe(true);
      expect(recordedRuns(root)).toBe(runs);
      expect((await run(root, "resume")).rows).toBe(FILES * LINES);
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  }, 240_000);

function context(overrides: Partial<AppContext>): AppContext {
  return { sqlite: new Database(":memory:"), ...overrides } as AppContext;
}

test("a closing server waits for the run it interrupts, then refuses another", async () => {
  let interrupt!: (error: Error) => void, calls = 0;
  const started = Promise.withResolvers<void>();
  const ctx = context({ syncRunner: () => { calls++; started.resolve(); return new Promise<SyncRunResult>((_, reject) => { interrupt = reject; }); } });
  try {
    const run = startSyncCompletion(process.cwd(), "auto", "incremental", ctx, undefined, undefined, undefined, "archive")!;
    await started.promise;
    let settled = false;
    const stopped = stopSyncForShutdown(ctx)!.then(() => { settled = true; });
    await Bun.sleep(20);
    expect(settled).toBe(false);
    interrupt(new Error("stopped"));
    expect(await run).toBeNull();
    await stopped;
    expect(startSyncCompletion(process.cwd(), "auto", "incremental", ctx)).toBeNull();
    expect(stopSyncForShutdown(ctx)).toBeNull();
    expect(calls).toBe(1);
  } finally { ctx.sqlite.close(); }
});

test("closing while a run still reads account limits never starts its sync process", async () => {
  let calls = 0;
  const reading = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  const ctx = context({ syncRunner: async () => { calls++; throw new Error("must not run"); },
    refreshLiveReadings: () => { entered.resolve(); return reading.promise; } });
  try {
    const run = startSyncCompletion(process.cwd(), "manual", "incremental", ctx)!;
    await entered.promise;
    const stopped = stopSyncForShutdown(ctx)!;
    reading.resolve();
    expect(await run).toBeNull();
    await stopped;
    expect(calls).toBe(0);
  } finally { ctx.sqlite.close(); }
});
