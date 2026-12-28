import { expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureArchiveIdentity } from "./archive-inventory";
import { listArchivedConversations, restoreConversation, type RestoreFilter } from "./archive-restore";
import { archivePublicationPaths, publishArchiveFile } from "./archive-publication";
import { THREAD_NAMES_FILE } from "./codex-thread-names";

const id = (digit: number) => `${String(digit).repeat(8)}-0000-7000-8000-000000000000`;
const line = (value: unknown) => JSON.stringify(value) + "\n";
const codex = (digit: number, cwd: string, extra: object = {}) =>
  line({ timestamp: "2026-09-08T10:00:00.000Z", type: "session_meta", payload: { id: id(digit), cwd, source: "vscode", ...extra } })
  + line({ timestamp: "2026-09-08T11:30:00.000Z", type: "event_msg", payload: { type: "user_message", message: "hello ".repeat(500) } });
const claude = (cwd: string) => line({ type: "user", cwd, timestamp: "2026-09-10T12:00:00.000Z", message: "hi ".repeat(500) });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "archive-restore-")), archiveRoot = path.join(root, "archive");
  const codexHome = path.join(root, "user", ".codex"), claudeHome = path.join(root, "user", ".claude");
  fs.mkdirSync(archiveRoot); ensureArchiveIdentity(archiveRoot); fs.mkdirSync(codexHome, { recursive: true }); fs.mkdirSync(claudeHome);
  const options = { archiveRoot, databasePath: path.join(root, "copy.sqlite"), localStateRoot: path.join(root, "state"),
    env: { ...process.env, TOKENATLAS_TEMP_DIR: path.join(root, "scratch") }, roots: [
      { vendor: "codex", source: path.join(codexHome, "sessions"), destination: path.join(archiveRoot, "codex/PC-user/sessions") },
      { vendor: "codex", source: path.join(codexHome, "archived_sessions"), destination: path.join(archiveRoot, "codex/PC-user/archived_sessions") },
      { vendor: "claude", source: path.join(claudeHome, "projects"), destination: path.join(archiveRoot, "claude/PC") },
      { vendor: "codex", source: path.join(root, "gone", ".codex", "sessions"), destination: path.join(archiveRoot, "codex/PC-gone/sessions") },
      { vendor: "grok", source: path.join(root, "user", ".grok", "sessions"), destination: path.join(archiveRoot, "grok/PC/sessions") }] };
  const write = (relative: string, bytes: string, packed = true) => {
    const file = path.join(archiveRoot, relative + (packed ? ".zst" : "")); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, packed ? Bun.zstdCompressSync(bytes) : bytes); return file;
  };
  const rollout = (digit: number, day = "2026-09-08") => `rollout-${day}T10-00-00-${id(digit)}.jsonl`;
  const list = async (filter?: RestoreFilter) => await listArchivedConversations(options, filter);
  return { root, options, codexHome, claudeHome, write, rollout, list, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("the listing holds what only the archive has, with filters by project, start day, provider and id", async () => {
  const f = fixture();
  try {
    f.write(`codex/PC-user/sessions/2026/09/08/${f.rollout(1)}`, codex(1, "C:\\work\\Atlas"));
    f.write(`codex/PC-user/sessions/2026/09/09/${f.rollout(2, "2026-09-09")}`, codex(2, "C:\\work\\Other"), false);
    f.write(`codex/PC-user/sessions/2026/09/08/${f.rollout(3)}`, codex(3, "C:\\work\\Atlas", { source: { subagent: { other: "review" } }, parent_thread_id: id(1) }));
    f.write(`codex/PC-user/sessions/2026/09/08/${f.rollout(4)}`, codex(4, "C:\\work\\Atlas"));
    fs.mkdirSync(path.join(f.codexHome, "archived_sessions")); fs.writeFileSync(path.join(f.codexHome, "archived_sessions", f.rollout(4) + ".zst"), "present");
    f.write(`codex/PC-gone/sessions/2026/09/08/${f.rollout(5)}`, codex(5, "C:\\work\\Atlas"));
    f.write(`codex/PC-user/sessions/2026/09/08/${f.rollout(6)}.zst.conflict-${"a".repeat(64)}.source`, codex(6, "C:\\work\\Atlas"), false);
    f.write(`claude/PC/C--work-Atlas/${id(7)}.jsonl`, claude("C:\\work\\Atlas"));
    fs.writeFileSync(path.join(f.options.archiveRoot, "codex/PC-user", THREAD_NAMES_FILE), line({ id: id(1), thread_name: "Named thread", updated_at: "" }));
    const ids = async (filter?: RestoreFilter) => (await f.list(filter)).conversations.map(item => item.id[0]);

    const all = await f.list();
    expect(all).toMatchObject({ present: 1, subagents: 1 });
    expect(all.conversations.map(item => [item.id[0], item.vendor, item.startedOn, item.project, item.name])).toEqual([
      ["1", "codex", "2026-09-08", "C:\\work\\Atlas", "Named thread"], ["2", "codex", "2026-09-09", "C:\\work\\Other", null],
      ["7", "claude", "2026-09-10", "C:\\work\\Atlas", null]]);
    expect(await ids({ project: "atlas" })).toEqual(["1", "7"]); expect(await ids({ project: "atlas", subagents: true })).toEqual(["1", "3", "7"]);
    expect(await ids({ from: "2026-09-09" })).toEqual(["2", "7"]); expect(await ids({ to: "2026-09-09", vendor: "codex" })).toEqual(["1", "2"]);
    expect(await ids({ ids: ["33333333"] })).toEqual(["3"]);
  } finally { f.close(); }
});

test("a Claude conversation kept under two project folders is listed once, and not at all while Claude has either", async () => {
  const f = fixture();
  try {
    f.write(`claude/PC/C--work/${id(7)}.jsonl`, claude("C:\\work"), false);
    f.write(`claude/PC/C--work-tree/${id(7)}.jsonl`, claude("C:\\work") + claude("C:\\work\\tree"), false);
    expect((await f.list()).conversations.map(item => path.basename(path.dirname(item.target)))).toEqual(["C--work-tree"]);
    // The longer history wins also when it is packed smaller than the shorter plain copy, whichever folder the filter names.
    fs.rmSync(path.join(f.options.archiveRoot, `claude/PC/C--work-tree/${id(7)}.jsonl`)); f.write(`claude/PC/C--work-tree/${id(7)}.jsonl`, claude("C:\\work") + claude("C:\\work\\tree"));
    for (const project of [undefined, "c--work-tree", "C:\\work"]) {
      const [item, ...rest] = (await f.list({ project })).conversations; expect(rest).toEqual([]);
      expect(path.basename(path.dirname(item!.target))).toBe("C--work-tree"); expect(item!.others).toHaveLength(1);
    }
    const other = path.join(f.claudeHome, "projects", "C--elsewhere"); fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, `${id(7)}.jsonl`), claude("C:\\work"));
    expect((await f.list()).conversations).toEqual([]);
  } finally { f.close(); }
});

test("a Codex thread returns unpacked to its original path with its own last activity time", async () => {
  const f = fixture();
  try {
    const text = codex(1, "C:\\work"), relative = `sessions/2026/09/08/${f.rollout(1)}`, stored = f.write(`codex/PC-user/${relative}`, text);
    f.write(`codex/PC-user/archived_sessions/${f.rollout(1)}`, text);
    const [item, ...others] = (await f.list()).conversations, before = fs.readFileSync(stored); expect(others).toEqual([]);
    expect(restoreConversation(item!, f.options)).toEqual({ files: 1, bytes: Buffer.byteLength(text), restored: true, divergent: [] });
    const target = path.join(f.codexHome, relative);
    expect(fs.readFileSync(target, "utf8")).toBe(text); expect(fs.statSync(target).mtime.toISOString()).toBe("2026-09-08T11:30:00.000Z");
    expect(fs.readFileSync(stored)).toEqual(before); expect(fs.readdirSync(f.codexHome)).toEqual(["sessions"]);
    expect(await f.list()).toMatchObject({ conversations: [], present: 1 });
  } finally { f.close(); }
});

test("a thread Codex moved is restored from its longest copy, and a copy that differs is reported", async () => {
  const f = fixture();
  try {
    const text = codex(1, "C:\\work"), relative = `sessions/2026/09/08/${f.rollout(1)}`, longer = text + line({ later: 1 });
    f.write(`codex/PC-user/${relative}`, text, false); f.write(`codex/PC-user/archived_sessions/${f.rollout(1)}`, longer);
    f.write(`codex/PC-user/sessions/2026/09/08/${f.rollout(2)}`, codex(2, "C:\\work")); f.write(`codex/PC-user/archived_sessions/${f.rollout(2)}`, codex(2, "C:\\other") + longer);
    const [moved, forked, ...rest] = (await f.list()).conversations; expect(rest).toEqual([]);
    expect(restoreConversation(moved!, f.options)).toMatchObject({ restored: true, divergent: [] });
    expect(fs.readFileSync(path.join(f.codexHome, relative), "utf8")).toBe(longer); expect(fs.existsSync(path.join(f.codexHome, "archived_sessions"))).toBe(false);
    expect(restoreConversation(forked!, f.options)).toMatchObject({ restored: true, divergent: [path.join(f.options.archiveRoot, `codex/PC-user/sessions/2026/09/08/${f.rollout(2)}`)] });
  } finally { f.close(); }
});

test("nothing is restored through a linked project folder", async () => {
  const f = fixture();
  try {
    f.write(`claude/PC/C--work/${id(7)}.jsonl`, claude("C:\\work")); f.write(`claude/PC/C--work/${id(7)}/subagents/agent-a.jsonl`, claude("C:\\work"));
    const outside = path.join(f.root, "outside"), project = path.join(f.claudeHome, "projects", "C--work"); fs.mkdirSync(outside); fs.mkdirSync(path.dirname(project));
    fs.symlinkSync(outside, project, "junction");
    const [item] = (await f.list()).conversations;
    expect(() => restoreConversation(item!, f.options)).toThrow("behind a linked folder"); expect(fs.readdirSync(outside)).toEqual([]);
    fs.rmSync(project, { recursive: true }); fs.mkdirSync(path.join(project, id(7)), { recursive: true }); fs.symlinkSync(outside, path.join(project, id(7), "subagents"), "junction");
    expect(() => restoreConversation(item!, f.options)).toThrow("behind a linked folder"); expect(fs.readdirSync(outside)).toEqual([]); expect(fs.existsSync(item!.target)).toBe(false);
  } finally { f.close(); }
});

test("a Claude conversation returns with its subagents and tool results, dated now so Claude does not delete it by age", async () => {
  const f = fixture();
  try {
    const main = claude("C:\\work"), agent = claude("C:\\work\\agent"), folder = `claude/PC/C--work/${id(7)}`, started = Date.now();
    f.write(`${folder}.jsonl`, main); f.write(`${folder}/subagents/agent-a.jsonl`, agent); f.write(`${folder}/subagents/agent-b.jsonl`, agent, false);
    f.write(`${folder}/tool-results/output.txt`, "result", false); f.write(`${folder}/subagents/agent-a.jsonl.superseded-${"b".repeat(64)}.reading`, "old", false);
    f.write(`${folder}/subagents/agent-c.jsonl.zst.conflict-${"c".repeat(64)}.source`, "other", false);
    const [item] = (await f.list()).conversations;
    expect(restoreConversation(item!, f.options).files).toBe(4);
    const project = path.join(f.claudeHome, "projects", "C--work");
    const restored = (fs.readdirSync(project, { recursive: true }) as string[]).filter(name => /\.\w+$/.test(name)).map(name => name.replaceAll("\\", "/")).sort();
    expect(restored).toEqual([`${id(7)}.jsonl`, `${id(7)}/subagents/agent-a.jsonl`, `${id(7)}/subagents/agent-b.jsonl`, `${id(7)}/tool-results/output.txt`].sort());
    expect(fs.readFileSync(path.join(project, `${id(7)}.jsonl`), "utf8")).toBe(main);
    for (const name of restored) expect(fs.statSync(path.join(project, name)).mtimeMs).toBeGreaterThanOrEqual(started - 2000);
  } finally { f.close(); }
});

test("an existing file is never replaced, also one that appears while its restore is prepared", async () => {
  const f = fixture();
  try {
    f.write(`claude/PC/C--work/${id(7)}.jsonl`, claude("C:\\work"));
    const [item] = (await f.list()).conversations, link = fs.linkSync.bind(fs);
    const race = spyOn(fs, "linkSync").mockImplementation(((from, to) => { fs.writeFileSync(to, "newer"); link(from, to); }) as typeof fs.linkSync);
    try { expect(restoreConversation(item!, f.options)).toMatchObject({ files: 0, restored: false }); } finally { race.mockRestore(); }
    expect(fs.readFileSync(item!.target, "utf8")).toBe("newer");
    expect(restoreConversation(item!, f.options).files).toBe(0); expect(fs.readFileSync(item!.target, "utf8")).toBe("newer");
    expect(fs.readdirSync(f.claudeHome)).toEqual(["projects"]);
  } finally { f.close(); }
});

test("a damaged or shortened archive copy is refused and leaves nothing in the provider's folder", async () => {
  const f = fixture();
  try {
    const text = claude("C:\\work") + line({ more: 1 }), stored = path.join(f.options.archiveRoot, `claude/PC/C--work/${id(7)}.jsonl`), original = path.join(f.root, "provider.jsonl");
    fs.writeFileSync(original, text); publishArchiveFile(original, stored, { ...f.options, jsonl: true });
    const [item] = (await f.list()).conversations;
    fs.writeFileSync(stored, claude("C:\\work")); expect(() => restoreConversation(item!, f.options)).toThrow("no longer holds");
    // A longer copy is refused too when its accepted beginning was altered; one that only grew is restored below.
    const altered = text.replace("hi hi", "hi no") + line({ later: 1 }); expect(altered.length).toBeGreaterThan(text.length);
    fs.writeFileSync(stored, altered); expect(() => restoreConversation(item!, f.options)).toThrow("no longer holds");
    const state = archivePublicationPaths(f.options.archiveRoot, stored, f.options).state, record = fs.readFileSync(state);
    fs.writeFileSync(stored, text); fs.writeFileSync(state, "{}"); expect(() => restoreConversation(item!, f.options)).toThrow("Invalid local archive publication state");
    // Without the local checkpoint the archive's record of the plain copy decides.
    fs.rmSync(state); fs.writeFileSync(stored, claude("C:\\work")); expect(() => restoreConversation(item!, f.options)).toThrow("no longer holds");
    fs.writeFileSync(state, record);
    fs.writeFileSync(stored, text + '{"partial":'); expect(() => restoreConversation(item!, f.options)).toThrow("incomplete");
    fs.rmSync(stored); fs.writeFileSync(`${stored}.zst`, Bun.zstdCompressSync(text).subarray(0, 60)); expect(() => restoreConversation(item!, f.options)).toThrow("Cannot decode");
    expect(fs.existsSync(path.join(f.claudeHome, "projects"))).toBe(false); expect(fs.readdirSync(f.claudeHome)).toEqual([]);
    const grown = text + line({ later: 1 }); fs.rmSync(`${stored}.zst`); fs.writeFileSync(stored, grown);
    restoreConversation(item!, f.options); expect(fs.readFileSync(item!.target, "utf8")).toBe(grown);
  } finally { f.close(); }
});

test("the production import counts a repacked, deleted, restored and continued conversation once", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "archive-restore-trial-"));
  try {
    const user = path.join(root, "profiles", "fixture"), config = path.join(root, "config");
    fs.mkdirSync(user, { recursive: true }); fs.mkdirSync(config); fs.writeFileSync(path.join(root, "fixture-only"), "1");
    fs.writeFileSync(path.join(config, "accounts.json"), JSON.stringify({ version: 2, subscriptions: [], sources: [] }));
    const child = Bun.spawn([process.execPath, path.resolve("scripts/acceptance/archive-restore-trial.ts")], {
      cwd: process.cwd(), env: { ...process.env, TOKENATLAS_RESTORE_TRIAL_ROOT: root, TOKENATLAS_ARCHIVE: path.join(root, "archive"), TOKENATLAS_CONFIG: config,
        TOKENATLAS_DB: path.join(root, "copy.sqlite"), TOKENATLAS_LOCAL_STATE: path.join(root, "local"), TOKENATLAS_TEMP_DIR: path.join(root, "scratch"),
        TOKENATLAS_FROZEN_CONFIG: "1", USERPROFILE: user, APPDATA: path.join(user, "AppData", "Roaming"), LOCALAPPDATA: path.join(user, "AppData", "Local"),
        TOKENATLAS_MACHINE: "fixture-pc", TOKENATLAS_LOGIN: "fixture" }, stdout: "pipe", stderr: "pipe" });
    const watchdog = setTimeout(() => child.kill(), 90_000);
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    clearTimeout(watchdog); expect({ exit, stdout, stderr }).toMatchObject({ exit: 0 });
    const report = JSON.parse(fs.readFileSync(path.join(root, "result.json"), "utf8"));
    for (const vendor of ["codex", "claude"])
      expect(report[vendor]).toMatchObject({ repackChanged: false, restoredChanged: false, calls: [1, 2], rebuild: "same calls" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}, 100_000);
