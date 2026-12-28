import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Database } from "../../src/db/sqlite";
import { ensureCodexSchema } from "../../src/ingest/codex";
import { createTestDatabase, confirmLocalHistory } from "../../src/sync/test-support";
import { SyncCoordinator } from "../../src/sync/coordinator";
import { ARCHIVE_ROOT, HOME_DIR, LOGIN, MACHINE } from "../../src/config/paths";
import { ensureArchiveIdentity } from "../../src/sync/archive-inventory";
import { SyncFileQueue } from "../../src/sync/file-queue";
import { archiveCopyRoots } from "../../src/sync/mirror";
import { advanceArchiveCompression, startArchiveCompression } from "../../src/sync/archive-compression";
import { listArchivedConversations, restoreConversation } from "../../src/sync/archive-restore";
import { archivedThreadNames } from "../../src/sync/codex-thread-names";

// This runner is deliberately limited to an isolated fixture selected by its parent test.
const root = process.env.TOKENATLAS_RESTORE_TRIAL_ROOT;
if (!root || !path.isAbsolute(root) || !fs.existsSync(path.join(root, "fixture-only")))
  throw new Error("An isolated fixture-only trial root is required");
for (const selected of [ARCHIVE_ROOT, HOME_DIR, process.env.APPDATA!, process.env.TOKENATLAS_CONFIG!, process.env.TOKENATLAS_LOCAL_STATE!])
  assert(!path.relative(root, selected).startsWith(".."), "trial selections must stay inside its copy");

const line = (value: unknown) => JSON.stringify(value) + "\n";
const id = "11111111-0000-7000-8000-000000000000", project = "C:\\work\\atlas";
/** Repeated context further apart than the window of a loosely packed file. */
let block = "";
for (let hash = "seed"; block.length < 3 * 1024 * 1024; block += hash) hash = createHash("sha512").update(hash).digest("base64");
const vendors = {
  codex: {
    table: "events", usage: "path,ts,model,response_id,in_tok,cached_in,cache_write,out_tok,reasoning_out", original: path.join(HOME_DIR, ".codex", "sessions", "2026", "09", "08", `rollout-2026-09-08T10-00-00-${id}.jsonl.zst`),
    archived: path.join(ARCHIVE_ROOT, "codex", `${MACHINE}-${LOGIN}`, "sessions", "2026", "09", "08", `rollout-2026-09-08T10-00-00-${id}.jsonl.zst`),
    history: line({ timestamp: "2026-09-08T10:00:00Z", type: "session_meta", payload: { id, originator: "Codex Desktop", cwd: project, source: "vscode" } })
      + line({ type: "turn_context", payload: { model: "m", service_tier: "default" } }),
    padding: line({ type: "response_item", payload: { image: block } }) + line({ type: "compacted", payload: { image: block } }),
    call: (call: string, minute: string) => line({ timestamp: `2026-09-08T10:${minute}:00Z`, type: "token_usage_record", payload: { thread_id: id,
      response_id: call, usage: { input_tokens: 100, cached_input_tokens: 2, cache_write_input_tokens: 0, output_tokens: 10, reasoning_output_tokens: 1 } } }),
  },
  claude: {
    table: "claude_events", usage: "path,ts,model,call_id,in_uncached,in_cache_read,in_cache_write,out_total,out_thinking", original: path.join(HOME_DIR, ".claude", "projects", "C--work-atlas", `${id}.jsonl`),
    archived: path.join(ARCHIVE_ROOT, "claude", MACHINE, "C--work-atlas", `${id}.jsonl.zst`),
    history: line({ type: "user", sessionId: id, cwd: project, timestamp: "2026-09-08T10:00:00Z", message: { content: "hello" } }),
    padding: line({ type: "attachment", image: block }) + line({ type: "attachment", image: block }),
    call: (call: string, minute: string) => line({ type: "assistant", sessionId: id, cwd: project, timestamp: `2026-09-08T10:${minute}:00Z`,
      message: { id: call, model: "claude-sonnet-fixture", usage: { input_tokens: 100, output_tokens: 10 } } }),
  },
};
fs.mkdirSync(ARCHIVE_ROOT, { recursive: true }); ensureArchiveIdentity(ARCHIVE_ROOT);
const report: Record<string, unknown> = {};
for (const [vendor, kind] of Object.entries(vendors) as Array<[keyof typeof vendors, typeof vendors["codex"]]>) {
  const fixture = createTestDatabase(), dbPath = path.join(root, `${vendor}.sqlite`);
  const setup = new Database(fixture.dbPath); ensureCodexSchema(setup); setup.close();
  fs.copyFileSync(fixture.dbPath, dbPath); confirmLocalHistory(dbPath);
  const request = { trigger: "manual" as const, mode: "incremental" as const, scope: { kind: "vendor" as const, vendor } };
  const start = (selected: string) => new SyncCoordinator({ dbPath: selected, rootDir: process.cwd(), configFingerprint: () => "fixture-only",
    prepareStage: () => {}, refreshDerived: () => {} });
  let db = new Database(dbPath), coordinator = start(dbPath);
  const facts = () => db.query(`SELECT * FROM ${kind.table} ORDER BY rowid`).all();
  const usage = () => db.query(`SELECT ${kind.usage} FROM ${kind.table} ORDER BY ts`).all();
  const run = async (files: string[] = []) => {
    const queue = new SyncFileQueue(ARCHIVE_ROOT);
    try { for (const file of files) queue.enqueue(file, vendor); } finally { queue.close(); }
    const result = await coordinator.enter(request).completion;
    assert.equal(result.status, "success", JSON.stringify(result.vendors)); return result.vendors[0]!;
  };
  try {
    const text = kind.history + kind.padding + kind.call("r1", "01"), plain = kind.original.replace(/\.zst$/, ""), packed = plain !== kind.original;
    fs.mkdirSync(path.dirname(kind.original), { recursive: true });
    fs.writeFileSync(kind.original, packed ? Bun.zstdCompressSync(text, { level: 3 }) : text);
    if (vendor === "codex") fs.writeFileSync(path.join(HOME_DIR, ".codex", "session_index.jsonl"), line({ id, thread_name: "Named thread", updated_at: "2026-09-08T10:00:00Z" }));
    await run(); const accepted = facts(); assert.equal(accepted.length, 1);

    // Pack Claude's plain copy, and repack the loose copy Codex made itself.
    const before = packed ? kind.archived : kind.archived.replace(/\.zst$/, ""), old = new Date("2026-09-09"), storedBefore = fs.statSync(before).size;
    fs.utimesSync(before, old, old);
    const options = { archiveRoot: ARCHIVE_ROOT, databasePath: dbPath, vendors: [vendor] }, job = startArchiveCompression(options);
    const packing = await advanceArchiveCompression(options, job.jobId);
    assert.equal(packing.status, "complete", JSON.stringify(packing)); assert.equal(packing.job.compressed, 1);
    const storedAfter = fs.statSync(kind.archived).size; assert(storedAfter < storedBefore * 0.6);
    const repacked = await run([kind.original]); assert.equal(repacked.dataChanged, false); assert.deepEqual(facts(), accepted);
    assert.equal(fs.statSync(kind.archived).size, storedAfter, "a loose provider original must not undo the repacking");

    // The provider deletes its history; the archive and the counted usage stay.
    fs.unlinkSync(kind.original); await run([kind.original]); assert.deepEqual(facts(), accepted);
    const restoreOptions = { archiveRoot: ARCHIVE_ROOT, databasePath: dbPath, roots: archiveCopyRoots() };
    const { conversations } = await listArchivedConversations(restoreOptions, { vendor, project: "atlas" });
    assert.equal(conversations.length, 1); assert.equal(conversations[0]!.target, plain);
    if (vendor === "codex") assert.equal(conversations[0]!.name, "Named thread");
    assert.equal(restoreConversation(conversations[0]!, restoreOptions).files, 1); assert.equal(fs.readFileSync(plain, "utf8"), text);

    const stored = fs.readFileSync(kind.archived), restored = await run([plain]);
    assert.equal(restored.dataChanged, false); assert.deepEqual(facts(), accepted, "a restored conversation must not be counted again");
    assert.deepEqual(fs.readFileSync(kind.archived), stored);

    // Work continues in the restored conversation: only the new call is added.
    fs.appendFileSync(plain, kind.call("r2", "02")); await run([plain]);
    const counted = usage(), continued = facts(); assert.equal(continued.length, 2); assert.deepEqual(continued[0], accepted[0]);
    coordinator.close(); db.close();

    const reference = createTestDatabase();
    try {
      const empty = new Database(reference.dbPath); ensureCodexSchema(empty); empty.close();
      db = new Database(reference.dbPath); coordinator = start(reference.dbPath);
      const rebuild = await coordinator.enter({ ...request, mode: "full", collection: "archive" }).completion;
      assert.equal(rebuild.status, "success", JSON.stringify(rebuild.vendors)); assert.deepEqual(usage(), counted, "a rebuild from the archive must give the same calls and tokens");
    } finally { coordinator.close(); db.close(); fs.rmSync(reference.directory, { recursive: true, force: true }); }
    db = new Database(dbPath); coordinator = start(dbPath);
    report[vendor] = { storedBefore, storedAfter, repackChanged: repacked.dataChanged, restoredChanged: restored.dataChanged,
      calls: [accepted.length, continued.length], rebuild: "same calls" };
  } finally { coordinator.close(); db.close(); fs.rmSync(fixture.directory, { recursive: true, force: true }); }
}
assert.deepEqual([...archivedThreadNames(path.join(ARCHIVE_ROOT, "codex", `${MACHINE}-${LOGIN}`))], [[id, "Named thread"]]);
fs.writeFileSync(path.join(root, "result.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
