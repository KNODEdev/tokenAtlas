import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyAccountsDocument } from "./test-support";
import { removeTestFixture } from "../test-cleanup";

test("an ordinary sync restores a session whose archive copy a cloud folder put back to an older version", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ta-rolled-back-"));
  const home = path.join(root, "users", "fixture"), archive = path.join(root, "archive"), config = path.join(root, "config");
  for (const directory of [home, archive, config]) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(config, "accounts.json"), JSON.stringify(emptyAccountsDocument()));
  const module = (relative: string) => JSON.stringify(new URL(relative, import.meta.url).href);
  const script = `
    import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path";
    import { drizzle } from "drizzle-orm/bun-sqlite";
    import { Database } from ${module("../db/sqlite.ts")};
    import { applyDrizzleMigrations } from ${module("../db/migrate.ts")};
    import { readOnboarding, saveOnboarding } from ${module("../config/onboarding.ts")};
    import { SyncCoordinator } from ${module("./coordinator.ts")};
    import { SyncFileQueue } from ${module("./file-queue.ts")};
    import { syncFileRoots } from ${module("./mirror.ts")};
    import { ensureArchiveIdentity } from ${module("./archive-inventory.ts")};
    const archive = process.env.TOKENATLAS_ARCHIVE!, dbPath = process.env.TOKENATLAS_DB!;
    ensureArchiveIdentity(archive);
    const source = path.join(process.env.USERPROFILE!, ".claude", "projects", "project", "conversation.jsonl");
    const copy = path.join(archive, "claude", "FIXTURE", "project", "conversation.jsonl");
    const line = (id: string, day: string) => JSON.stringify({ type: "assistant", sessionId: "session", timestamp: day + "T10:00:00Z",
      message: { id, model: "claude-sonnet", usage: { input_tokens: 10, output_tokens: 1 } } }) + "\\n";
    const older = line("first", "2026-03-01"), full = older + line("second", "2026-03-02");
    fs.mkdirSync(path.dirname(source), { recursive: true }); fs.writeFileSync(source, full);
    const db = new Database(dbPath, { create: true }); applyDrizzleMigrations(drizzle(db));
    const consent = readOnboarding(dbPath);
    saveOnboarding(dbPath, { ...consent, required: false, confirmedAt: new Date().toISOString(), access: { ...consent.access, localHistory: true } });
    const coordinator = new SyncCoordinator({ dbPath, rootDir: process.cwd(), refreshDerived: () => {} }), queue = new SyncFileQueue(archive);
    const run = async () => { const result = await coordinator.enter({ trigger: "manual", scope: { kind: "vendor", vendor: "claude" }, mode: "incremental" }).completion;
      assert.equal(result.status, "success", JSON.stringify(result.error ?? result.vendors.map(vendor => vendor.error))); };
    const calls = () => (db.query("SELECT call_id FROM claude_events ORDER BY call_id").all() as any[]).map(row => row.call_id);
    try {
      await run(); assert.equal(fs.readFileSync(copy, "utf8"), full); const imported = calls(); assert.equal(imported.length, 2);
      const cold = new Date("2026-03-01T12:00:00Z"); fs.writeFileSync(copy, older); fs.utimesSync(copy, cold, cold); queue.signal(copy, syncFileRoots());
      await run(); assert.equal(fs.readFileSync(copy, "utf8"), older); assert.equal(calls().length, 1);
      // The import may check the changed copy once more; the sync after that copies the original.
      for (let runs = 0; runs < 2 && fs.statSync(copy).size < full.length; runs++) await run();
      assert.equal(fs.readFileSync(copy, "utf8"), full); assert.deepEqual(calls(), imported);
      const written = fs.statSync(copy).mtimeMs; await run(); assert.equal(fs.statSync(copy).mtimeMs, written);
      console.log("ROLLED_BACK_PASS");
    } finally { queue.close(); coordinator.close(); db.close(); }
  `;
  const child = Bun.spawn([process.execPath, "--eval", script], { cwd: path.resolve(import.meta.dir, "../.."), env: { ...process.env,
    TOKENATLAS_ARCHIVE: archive, TOKENATLAS_CONFIG: config, TOKENATLAS_LOCAL_STATE: path.join(root, "state"), TOKENATLAS_DB: path.join(root, "atlas.sqlite"),
    TOKENATLAS_RECONCILE_MINUTES: "0.0001", TOKENATLAS_MACHINE: "FIXTURE", TOKENATLAS_LOGIN: "fixture", USERPROFILE: home, HOME: home, APPDATA: path.join(home, "AppData", "Roaming") },
    stdout: "pipe", stderr: "pipe" });
  try {
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect({ exit, stderr: exit ? stderr : "" }).toEqual({ exit: 0, stderr: "" });
    expect(stdout).toContain("ROLLED_BACK_PASS");
  } finally { await child.exited; removeTestFixture(root, { recursive: true, force: true }); }
}, 60000);
