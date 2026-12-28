import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { randomUUID } from "node:crypto";
import { archiveSourceIdentity, compressedArchiveSource, jsonlArchiveSource } from "../shared/archive-codec-path";
import { archiveRepresentations, selectArchiveRepresentation, withDecodedArchiveFiles } from "../ingest/archive-codec";
import { requirePublishedHistory } from "./archive-publication";
import { fileDigest, inspectJsonl } from "./jsonl-inspection";
import { archivedThreadNames } from "./codex-thread-names";

/**
 * Puts archived conversations back into the Codex or Claude folder they came from. They return to
 * their original path, so the next copy pass meets the history the archive already holds and counts
 * nothing twice. The archive is only read, and a file that exists in the provider's folder is never
 * replaced.
 */
export interface RestoreRoot { vendor: string; source: string; destination: string }
export interface RestoreOptions {
  archiveRoot: string;
  /** This computer's provider folders beside their archive folders (mirror.ts, archiveCopyRoots). */
  roots: readonly RestoreRoot[];
  databasePath?: string;
  localStateRoot?: string;
  env?: Record<string, string | undefined>;
}
export interface RestoreFilter {
  vendor?: "codex" | "claude";
  /** Conversation ids or their beginnings. */
  ids?: readonly string[];
  /** Part of the project folder. */
  project?: string;
  /** Local days (YYYY-MM-DD) on which the conversation started. */
  from?: string; to?: string;
  /** Codex keeps the threads of its subagents as separate conversations. */
  subagents?: boolean;
}
export interface ArchivedConversation {
  vendor: "codex" | "claude"; id: string; name: string | null; project: string; startedOn: string | null; subagent: boolean;
  /** Plain archive name; the file itself may be packed. */
  archived: string;
  target: string;
  /** Provider folder, for example ~/.codex. */
  home: string;
  storedBytes: number;
}
export interface RestoreListing {
  conversations: ArchivedConversation[];
  /** Matching conversations the provider still has. */
  present: number;
  /** Codex subagent threads left out of the listing. */
  subagents: number;
}

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const CODEX_FILE = new RegExp(`^rollout-(\\d{4}-\\d{2}-\\d{2})T[\\d-]+-(${UUID})\\.jsonl(?:\\.zst)?$`, "i");
const CLAUDE_FILE = new RegExp(`^(${UUID})\\.jsonl(?:\\.zst)?$`, "i");
// Evidence and unfinished writes beside the copies, never a provider's own file.
const ARTEFACT = /\.conflict-[0-9a-f]+(?:\.|$)|\.superseded-[0-9a-f]+\.reading$|\.tmp-/i;
const HEAD_BYTES = 256 * 1024;
const HEAD_READERS = 16;
const FREE_SPACE_RESERVE = 1024 ** 3;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const pathKey = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);

function entries(directory: string): fs.Dirent[] {
  try { return fs.readdirSync(directory, { withFileTypes: true }).filter(entry => !entry.isSymbolicLink()); }
  catch (error) { if (missing(error)) return []; throw error; }
}
function* filesBelow(directory: string): Generator<string> {
  for (const entry of entries(directory)) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* filesBelow(file);
    else if (entry.isFile()) yield file;
  }
}

/** Main conversations of a Claude projects folder, by their plain names. */
function claudeTranscripts(projects: string): Array<{ id: string; project: string; name: string }> {
  return entries(projects).filter(project => project.isDirectory()).flatMap(project => entries(path.join(projects, project.name)).flatMap(entry => {
    const id = entry.isFile() ? CLAUDE_FILE.exec(entry.name)?.[1]!.toLowerCase() : undefined;
    return id ? [{ id, project: project.name, name: archiveSourceIdentity(entry.name) }] : [];
  }));
}

/** The beginning of a transcript, without unpacking the rest of it. */
function readHead(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = fs.createReadStream(file, { highWaterMark: 64 * 1024 }), chunks: Buffer[] = [];
    const output = compressedArchiveSource(file) ? input.pipe(zlib.createZstdDecompress()) : input;
    let bytes = 0;
    const finish = () => { input.destroy(); output.destroy(); resolve(Buffer.concat(chunks).toString("utf8")); };
    output.on("data", (chunk: Buffer) => { chunks.push(chunk); if ((bytes += chunk.length) >= HEAD_BYTES) finish(); });
    output.once("end", finish); output.once("error", reject); input.once("error", reject);
  });
}
function firstText(head: string, field: string): string | null {
  const found = new RegExp(`"${field}":"((?:[^"\\\\]|\\\\.)*)"`).exec(head);
  if (!found) return null;
  try { return JSON.parse(`"${found[1]}"`) as string; } catch { return null; }
}
function localDay(timestamp: string | null): string | null {
  const date = new Date(timestamp ?? NaN);
  return Number.isNaN(date.getTime()) ? null
    : [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export async function listArchivedConversations(options: RestoreOptions, filter: RestoreFilter = {}): Promise<RestoreListing> {
  const found = new Map<string, ArchivedConversation>();
  const wantedId = (id: string) => !filter.ids?.length || filter.ids.some(prefix => id.startsWith(prefix.toLowerCase()));
  const wantedDay = (day: string | null) => (!filter.from || !!day && day >= filter.from) && (!filter.to || !!day && day <= filter.to);
  const local = new Map<string, Set<string>>(), names = new Map<string, Map<string, string>>();
  let present = 0;
  const add = (item: Omit<ArchivedConversation, "storedBytes" | "name" | "subagent">) => {
    const key = `${pathKey(item.home)}|${item.id}|${item.vendor === "claude" ? pathKey(item.target) : ""}`;
    // Codex moves a thread between its folders and the archive keeps both; the first root is the visible one.
    if (found.has(key)) return;
    found.set(key, { ...item, name: null, subagent: false, storedBytes: 0 });
  };
  for (const root of options.roots) {
    if (root.vendor !== "codex" && root.vendor !== "claude" || filter.vendor && filter.vendor !== root.vendor) continue;
    const home = path.dirname(root.source);
    if (!fs.existsSync(home)) continue;
    if (root.vendor === "codex") {
      if (!names.has(home)) names.set(home, archivedThreadNames(path.dirname(root.destination)));
      if (!local.has(home)) local.set(home, new Set(["sessions", "archived_sessions"].flatMap(folder =>
        [...filesBelow(path.join(home, folder))].flatMap(file => CODEX_FILE.exec(path.basename(file))?.[2]?.toLowerCase() ?? []))));
      for (const file of filesBelow(root.destination)) {
        const match = CODEX_FILE.exec(path.basename(file)), id = match?.[2]!.toLowerCase();
        if (!match || !id || !wantedId(id) || !wantedDay(match[1]!)) continue;
        const archived = archiveSourceIdentity(file);
        add({ vendor: "codex", id, project: "", startedOn: match[1]!, archived, home,
          target: path.join(root.source, path.relative(root.destination, archived)) });
      }
    } else {
      if (!local.has(home)) local.set(home, new Set(claudeTranscripts(root.source).map(file => file.id)));
      for (const { id, project, name } of claudeTranscripts(root.destination)) if (wantedId(id))
        add({ vendor: "claude", id, project, startedOn: null, home,
          archived: path.join(root.destination, project, name), target: path.join(root.source, project, name) });
    }
  }
  const absent = [...found.values()].filter(item => {
    const exists = local.get(item.home)!.has(item.id);
    if (exists) present++;
    return !exists;
  });
  const listed = new Map<string, ArchivedConversation>();
  let next = 0, subagents = 0;
  await Promise.all(Array.from({ length: Math.min(HEAD_READERS, absent.length) }, async () => {
    for (let item = absent[next++]; item; item = absent[next++]) {
      const stored = archiveRepresentations(item.archived);
      if (!stored.length) continue;
      const head = await readHead(stored[0]!), folder = item.project, cwd = firstText(head, "cwd");
      item.storedBytes = Math.max(...stored.map(file => fs.statSync(file).size));
      if (cwd) item.project = cwd;
      if (item.vendor === "claude") item.startedOn = localDay(firstText(head, "timestamp"));
      else item.subagent = /^[^\n]*"(?:source":\{"subagent"|parent_thread_id":")/.test(head);
      const project = filter.project?.toLowerCase();
      if (!wantedDay(item.startedOn) || project && !item.project.toLowerCase().includes(project) && !folder.toLowerCase().includes(project)) continue;
      if (item.subagent && !filter.subagents && !filter.ids?.length) { subagents++; continue; }
      if (item.vendor === "codex") item.name = names.get(item.home)!.get(item.id) ?? null;
      // A Claude conversation continued from another project folder has a copy in each; a second one would only repeat it.
      const key = `${pathKey(item.home)}|${item.id}`, other = listed.get(key);
      if (!other || other.storedBytes < item.storedBytes) listed.set(key, item);
    }
  }));
  return { conversations: [...listed.values()].sort((a, b) => (a.startedOn ?? "").localeCompare(b.startedOn ?? "") || a.id.localeCompare(b.id)),
    present, subagents };
}

/** The time of the last record, so that Codex lists the thread where it was. */
function lastActivity(file: string): Date | null {
  const size = fs.statSync(file).size, tail = Buffer.alloc(Math.min(size, HEAD_BYTES)), descriptor = fs.openSync(file, "r");
  try { fs.readSync(descriptor, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(descriptor); }
  const date = new Date([...tail.toString("utf8").matchAll(/"timestamp":"([^"]+)"/g)].at(-1)?.[1] ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Writes a verified copy that appears under its name complete or not at all. */
function place(source: string, target: string, home: string, digest: string, time: Date): boolean {
  const { bavail, bsize } = fs.statfsSync(home), bytes = fs.statSync(source).size;
  if (bavail * bsize < bytes + FREE_SPACE_RESERVE) throw new Error(`Not enough free space to restore ${target}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Beside the transcript folders: providers and the copy pass read only what is inside them.
  const staged = path.join(home, `.tokenatlas-restore-${randomUUID()}`);
  try {
    fs.copyFileSync(source, staged, fs.constants.COPYFILE_EXCL);
    fs.utimesSync(staged, time, time);
    const descriptor = fs.openSync(staged, "r+");
    try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    if (fileDigest(staged) !== digest) throw new Error(`Restored bytes differ from the archive: ${target}`);
    // A hard link, unlike a rename, fails when the provider created the file in the meantime.
    try { fs.linkSync(staged, target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    return true;
  } finally { fs.rmSync(staged, { force: true }); }
}

export interface RestoreResult { files: number; bytes: number }

/** Restores one listed conversation; its transcript comes last, so an interrupted restore is listed again. */
export function restoreConversation(item: ArchivedConversation, options: RestoreOptions): RestoreResult {
  const result: RestoreResult = { files: 0, bytes: 0 }, now = new Date();
  const restoreTranscript = (archived: string, target: string) => {
    if (fs.existsSync(target) || fs.existsSync(`${target}.zst`)) return;
    withDecodedArchiveFiles([selectArchiveRepresentation(archived, options)], ([decoded], assertStable) => {
      const known = requirePublishedHistory(options.archiveRoot, archived, options), reading = inspectJsonl(decoded!, true, known?.bytes);
      // The copy may have grown since, but it must still begin with everything this computer accepted.
      if (known?.bytes && reading.prefixDigest !== known.digest)
        throw new Error(`The archive copy no longer holds the history it was accepted with: ${archived}`);
      assertStable();
      // Claude deletes transcripts by age (30 days unless cleanupPeriodDays says otherwise): they start anew.
      const time = item.vendor === "codex" ? lastActivity(decoded!) ?? now : now;
      if (place(decoded!, target, item.home, reading.publishableDigest, time)) { result.files++; result.bytes += reading.bytes; }
    }, false, options);
  };
  if (item.vendor === "claude") {
    // Subagents and saved tool results live in a folder named after the conversation.
    const from = item.archived.slice(0, -".jsonl".length), to = item.target.slice(0, -".jsonl".length), done = new Set<string>();
    for (const file of filesBelow(from)) {
      if (ARTEFACT.test(path.basename(file))) continue;
      const archived = archiveSourceIdentity(file), target = path.join(to, path.relative(from, archived));
      if (done.has(archived)) continue;
      done.add(archived);
      if (jsonlArchiveSource(file)) restoreTranscript(archived, target);
      else if (!fs.existsSync(target) && place(file, target, item.home, fileDigest(file), now)) { result.files++; result.bytes += fs.statSync(target).size; }
    }
  }
  restoreTranscript(item.archived, item.target);
  return result;
}
