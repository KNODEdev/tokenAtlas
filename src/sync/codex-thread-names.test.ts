import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureArchiveIdentity } from "./archive-inventory";
import { archivedThreadNames, archiveThreadNames, installedCodex, nameCodexThreads, THREAD_NAMES_FILE } from "./codex-thread-names";

const line = (id: string, thread_name: string, updated_at = "2026-09-08T12:00:00Z") => JSON.stringify({ id, thread_name, updated_at }) + "\n";
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "thread-names-")), archiveRoot = path.join(root, "archive");
  const home = path.join(root, ".codex"), archived = path.join(archiveRoot, "codex", "PC-user");
  fs.mkdirSync(home); fs.mkdirSync(archiveRoot); ensureArchiveIdentity(archiveRoot);
  return { root, home, archived, index: path.join(home, THREAD_NAMES_FILE), copy: path.join(archived, THREAD_NAMES_FILE),
    archive: () => archiveThreadNames(home, archived, archiveRoot), close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("the archive keeps every name Codex ever had, and the latest name of a thread wins", () => {
  const f = fixture();
  try {
    expect(f.archive()).toBe(false); expect(fs.existsSync(f.archived)).toBe(false);
    fs.writeFileSync(f.index, line("one", "First") + line("two", "Second") + '{"id":"three","thread_na');
    expect(f.archive()).toBe(true); expect(fs.readFileSync(f.copy, "utf8")).toBe(line("one", "First") + line("two", "Second"));
    const written = fs.statSync(f.copy).mtimeMs; expect(f.archive()).toBe(false); expect(fs.statSync(f.copy).mtimeMs).toBe(written);
    // Codex rewrote its index without the first thread and renamed the second.
    fs.writeFileSync(f.index, line("two", "Renamed", "2026-09-09T12:00:00Z") + line("three", "Third"));
    expect(f.archive()).toBe(true);
    expect([...archivedThreadNames(f.archived)]).toEqual([["one", "First"], ["two", "Renamed"], ["three", "Third"]]);
  } finally { f.close(); }
});

test("restored threads are named through Codex's own server, and refusals or a missing Codex are reported", async () => {
  const f = fixture();
  try {
    const server = path.join(f.root, "server.ts"), log = path.join(f.home, "calls.log");
    fs.writeFileSync(server, `import fs from "node:fs";
      for await (const line of console) { const call = JSON.parse(line); fs.appendFileSync(process.env.CODEX_HOME + "/calls.log", JSON.stringify({ ...call, home: process.env.CODEX_HOME }) + "\\n");
        if (call.id) console.log(JSON.stringify(call.params.threadId === "refused" ? { id: call.id, error: { message: "no" } } : { id: call.id, result: {} })); }`);
    const names = new Map([["kept", 'A "quoted" name & more'], ["refused", "Other"]]);
    const command = [process.execPath, server], userHome = f.root;
    expect(await nameCodexThreads(f.home, names, { command, userHome })).toEqual(["refused"]);
    const calls = fs.readFileSync(log, "utf8").trim().split("\n").map(text => JSON.parse(text));
    expect(calls.map(call => call.method)).toEqual(["initialize", "initialized", "thread/name/set", "thread/name/set"]);
    expect(calls[2]).toMatchObject({ params: { threadId: "kept", name: 'A "quoted" name & more' }, home: f.home });
    const absent = [path.join(f.root, "no-such-codex")];
    expect(await nameCodexThreads(f.home, names, { command: absent, userHome })).toEqual(["kept", "refused"]);
    expect(await nameCodexThreads(f.home, new Map(), { command: absent, userHome })).toEqual([]);
    // Another account's Codex home names nothing and starts nothing: its configuration is not this user's.
    const other = path.join(f.root, "other-account"); fs.mkdirSync(other); fs.rmSync(log);
    expect(await nameCodexThreads(f.home, names, { command, userHome: other })).toEqual(["kept", "refused"]); expect(fs.existsSync(log)).toBe(false);
  } finally { f.close(); }
});

test("codex is taken from absolute PATH folders, never from the current folder or a relative entry", () => {
  const f = fixture(), name = process.platform === "win32" ? "codex.cmd" : "codex";
  try {
    const installed = path.join(f.root, "bin"), planted = path.join(f.root, "planted"); fs.mkdirSync(installed); fs.mkdirSync(planted);
    for (const folder of [installed, planted]) fs.writeFileSync(path.join(folder, name), "");
    const relative = path.relative(process.cwd(), planted), usable = path.isAbsolute(relative) ? "." : relative;
    expect(installedCodex([".", "", usable, installed].join(path.delimiter))).toBe(path.join(installed, name));
    expect(installedCodex([".", usable].join(path.delimiter))).toBeNull();
  } finally { f.close(); }
});
