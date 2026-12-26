import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Stopping the supervisor lets its server close by itself, on Windows too, where a killed process runs no signal
// handler; a server that does not respond is ended within a bounded time.
const module = (relative: string) => JSON.stringify(path.join(import.meta.dir, relative));
interface Stopped { code: number; ms: number; serverAlive: boolean; output: string }

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-supervisor-"));
  for (const dir of ["config", "archive", "state", "profile/AppData/Roaming", "profile/AppData/Local", "profile/.claude/projects/demo"])
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, "config", "accounts.json"), JSON.stringify({ version: 2, subscriptions: [], sources: [] }));
  fs.writeFileSync(path.join(root, ".env"), "");
  return root;
}

/** Runs a supervisor over `entrypoint`, waits for `ready` in its process, then sends the given signals (ms after ready). */
async function stopSupervisor(root: string, entrypoint: string, ready: string, signals: number[], closeTimeoutMs?: number, prepare = ""): Promise<Stopped> {
  const script = path.join(root, "supervisor.ts"), profile = path.join(root, "profile");
  fs.writeFileSync(script, `
    import fs from "node:fs";
    const { superviseServer } = await import(${module("supervisor.ts")});
    const root = ${JSON.stringify(root)}, database = process.env.TOKENATLAS_DB;
    ${prepare}
    const finished = superviseServer(${JSON.stringify(entrypoint)}, { database, envFile: root + "/.env", closeTimeoutMs: ${closeTimeoutMs} });
    while (!(${ready})) await Bun.sleep(10);
    const at = performance.now();
    for (const delay of ${JSON.stringify(signals)}) setTimeout(() => process.emit("SIGINT"), delay);
    const code = await finished;
    console.log("STOPPED" + JSON.stringify({ code, ms: performance.now() - at }));`);
  const child = Bun.spawn([process.execPath, script], { stdout: "pipe", stderr: "pipe", env: { ...process.env, PORT: "0",
    TOKENATLAS_DB: path.join(root, "atlas.sqlite"), TOKENATLAS_CONFIG: path.join(root, "config"), TOKENATLAS_ARCHIVE: path.join(root, "archive"),
    TOKENATLAS_LOCAL_STATE: path.join(root, "state"), TOKENATLAS_SYNC_MINUTES: "0", TOKENATLAS_PROBE_MINUTES: "0",
    TOKENATLAS_GEMINI_MINUTES: "0", TOKENATLAS_CLOUD_MINUTES: "0", TOKENATLAS_CONFIRM_LOCATIONS: "0",
    USERPROFILE: profile, HOME: profile, APPDATA: path.join(profile, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(profile, "AppData", "Local"), CODEX_HOME: "", CLAUDE_CONFIG_DIR: "", GROK_HOME: "", OneDrive: "" } });
  const [, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const result = stdout.match(/^STOPPED(.*)$/m);
  if (!result) throw new Error(`supervisor did not finish: ${stderr.slice(-3000)}${stdout.slice(-1000)}`);
  const pid = path.join(root, "server.pid");
  let serverAlive = false;
  if (fs.existsSync(pid)) try { process.kill(Number(fs.readFileSync(pid, "utf8")), 0); serverAlive = true; } catch { /* ended */ }
  return { ...JSON.parse(result[1]!), serverAlive, output: stdout + stderr };
}

/** A stand-in server: writes its process id once it runs, and handles the close request with `onMessage`. */
function standIn(root: string, onMessage: string): string {
  const script = path.join(root, "server.ts");
  fs.writeFileSync(script, `
    import fs from "node:fs";
    process.on("message", message => { ${onMessage} });
    setInterval(() => {}, 1000);
    fs.writeFileSync(${JSON.stringify(path.join(root, "server.pid"))}, String(process.pid));`);
  return script;
}
const STARTED = `fs.existsSync(root + "/server.pid") && fs.readFileSync(root + "/server.pid", "utf8")`;
const cleanup = (root: string) => fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

test.concurrent("a stopped supervisor lets the real server close during its first import", async () => {
  const root = fixture(), finished = new Date(Date.now() - 86_400_000);
  for (let file = 0; file < 20; file++) {
    const target = path.join(root, "profile", ".claude", "projects", "demo", `session-${file}.jsonl`);
    fs.writeFileSync(target, JSON.stringify({ type: "assistant", sessionId: `session-${file}`, timestamp: "2026-10-01T00:00:00Z",
      message: { id: `msg_${file}`, model: "claude-sonnet-4-5", usage: { input_tokens: 100, output_tokens: 10 } } }) + "\n");
    fs.utimesSync(target, finished, finished);
  }
  try {
    const stopped = await stopSupervisor(root, path.join(import.meta.dir, "api.ts"), "runs() > 0", [0], 60_000, `
      const { ensureArchiveIdentity } = await import(${module("../sync/archive-inventory.ts")});
      const { initializeOnboarding, readOnboarding, saveOnboarding } = await import(${module("../config/onboarding.ts")});
      const { Database } = await import("bun:sqlite");
      ensureArchiveIdentity(process.env.TOKENATLAS_ARCHIVE);
      initializeOnboarding(database, false);
      saveOnboarding(database, { ...readOnboarding(database), required: false, confirmedAt: new Date().toISOString(),
        access: { localHistory: true, accountLimits: false, cloudHistory: false, prices: false } });
      const runs = () => { let db; try { db = new Database(database, { readonly: true }); return db.query("SELECT count(*) AS n FROM sync_runs").get().n; }
        catch { return 0; } finally { db?.close(); } };`);
    // The server exits with 0 only after close() finished; a killed one reports its signal.
    expect(stopped.code, stopped.output).toBe(0);
    expect(stopped.output).not.toContain("closed database");
  } finally { cleanup(root); }
}, 120_000);

test.concurrent("a server that ignores the request is ended after the wait", async () => {
  const root = fixture();
  try {
    const stopped = await stopSupervisor(root, standIn(root, ""), STARTED, [0], 1_500);
    expect(stopped.code).not.toBe(0);
    expect(stopped.ms).toBeGreaterThanOrEqual(1_400);
    expect(stopped.ms).toBeLessThan(20_000);
    expect(stopped.serverAlive).toBe(false);
  } finally { cleanup(root); }
}, 60_000);

test.concurrent("a second signal ends a server that is still closing at once", async () => {
  const root = fixture();
  try {
    const stopped = await stopSupervisor(root, standIn(root, ""), STARTED, [0, 1_500], 45_000);
    expect(stopped.code).not.toBe(0);
    expect(stopped.ms).toBeLessThan(30_000);
    expect(stopped.serverAlive).toBe(false);
  } finally { cleanup(root); }
}, 60_000);

test.concurrent("one Ctrl+C delivered twice does not cut the clean close short", async () => {
  const root = fixture();
  try {
    const closing = `if (message.type === "close-server") setTimeout(() => process.exit(0), 800);`;
    const stopped = await stopSupervisor(root, standIn(root, closing), STARTED, [0, 50], 45_000);
    expect(stopped.code).toBe(0);
    expect(stopped.ms).toBeGreaterThanOrEqual(700);
  } finally { cleanup(root); }
}, 60_000);
