import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { archiveSourceIdentity, compressedArchiveSource, jsonlArchiveSource } from "../shared/archive-codec-path";
import { archiveRepresentations, prefixMatches, selectArchiveRepresentation, withDecodedArchiveFiles } from "../ingest/archive-codec";
import { readOriginalRecord } from "./archive-originals";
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
  /** Plain archive name of its longest copy; the file itself may be packed. */
  archived: string;
  /** Plain archive names of its other copies: a provider that moves a conversation leaves one in each folder. */
  others: string[];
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

/** Length of the longest history kept under an archive name; an unreadable one is no candidate. */
async function historyBytes(archived: string): Promise<number> {
  const sizes = await Promise.all(archiveRepresentations(archived).map(async file => {
    if (!compressedArchiveSource(file)) return fs.statSync(file).size;
    let bytes = 0;
    try { await pipeline(fs.createReadStream(file), zlib.createZstdDecompress(), async chunks => { for await (const chunk of chunks) bytes += chunk.length; }); }
    catch { return -1; }
    return bytes;
  }));
  return Math.max(-1, ...sizes);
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
  type Found = Pick<ArchivedConversation, "vendor" | "id" | "startedOn" | "home"> & { copies: Array<{ archived: string; target: string; folder: string }> };
  const found = new Map<string, Found>();
  const wantedId = (id: string) => !filter.ids?.length || filter.ids.some(prefix => id.startsWith(prefix.toLowerCase()));
  const wantedDay = (day: string | null) => (!filter.from || !!day && day >= filter.from) && (!filter.to || !!day && day <= filter.to);
  const local = new Map<string, Set<string>>(), names = new Map<string, Map<string, string>>();
  let present = 0;
  const add = (item: Omit<Found, "copies">, copy: Found["copies"][number]) => {
    const key = `${pathKey(item.home)}|${item.id}`, known = found.get(key);
    if (!known) found.set(key, { ...item, copies: [copy] });
    else if (!known.copies.some(other => other.archived === copy.archived)) known.copies.push(copy);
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
        add({ vendor: "codex", id, startedOn: match[1]!, home },
          { archived, folder: "", target: path.join(root.source, path.relative(root.destination, archived)) });
      }
    } else {
      if (!local.has(home)) local.set(home, new Set(claudeTranscripts(root.source).map(file => file.id)));
      for (const { id, project, name } of claudeTranscripts(root.destination)) if (wantedId(id))
        add({ vendor: "claude", id, startedOn: null, home },
          { archived: path.join(root.destination, project, name), folder: project, target: path.join(root.source, project, name) });
    }
  }
  const absent = [...found.values()].filter(item => {
    const exists = local.get(item.home)!.has(item.id);
    if (exists) present++;
    return !exists;
  });
  const conversations: ArchivedConversation[] = [];
  let next = 0, subagents = 0;
  await Promise.all(Array.from({ length: Math.min(HEAD_READERS, absent.length) }, async () => {
    for (let item = absent[next++]; item; item = absent[next++]) {
      const { copies, ...known } = item;
      // Moved or continued elsewhere, a conversation keeps a copy in each folder: the longest one is the whole of it.
      const lengths = copies.length > 1 ? await Promise.all(copies.map(copy => historyBytes(copy.archived))) : [0];
      const longest = copies[lengths.indexOf(Math.max(...lengths))]!, stored = archiveRepresentations(longest.archived);
      if (!stored.length) continue;
      // An unreadable copy stays listed: its restore names the fault.
      const head = await readHead(stored[0]!).catch(() => ""), project = firstText(head, "cwd") ?? longest.folder;
      const startedOn = item.vendor === "claude" ? localDay(firstText(head, "timestamp")) : item.startedOn;
      const subagent = item.vendor === "codex" && /^[^\n]*"(?:source":\{"subagent"|parent_thread_id":")/.test(head);
      const wanted = filter.project?.toLowerCase();
      if (!wantedDay(startedOn) || wanted && ![project, ...copies.map(copy => copy.folder)].some(name => name.toLowerCase().includes(wanted))) continue;
      if (subagent && !filter.subagents && !filter.ids?.length) { subagents++; continue; }
      conversations.push({ ...known, startedOn, project, subagent, name: names.get(item.home)?.get(item.id) ?? null,
        archived: longest.archived, others: copies.filter(copy => copy !== longest).map(copy => copy.archived),
        // Codex shows the threads of its first folder; the other one is its archive.
        target: item.vendor === "codex" ? copies[0]!.target : longest.target, storedBytes: Math.max(...stored.map(file => fs.statSync(file).size)) });
    }
  }));
  return { conversations: conversations.sort((a, b) => (a.startedOn ?? "").localeCompare(b.startedOn ?? "") || a.id.localeCompare(b.id)),
    present, subagents };
}

/** The time of the last record, so that Codex lists the thread where it was. */
function lastActivity(file: string): Date | null {
  const size = fs.statSync(file).size, tail = Buffer.alloc(Math.min(size, HEAD_BYTES)), descriptor = fs.openSync(file, "r");
  try { fs.readSync(descriptor, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(descriptor); }
  const date = new Date([...tail.toString("utf8").matchAll(/"timestamp":"([^"]+)"/g)].at(-1)?.[1] ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A link among the folders below a transcript root would carry the restored file out of the provider's folder. */
function assertPlainFolders(home: string, target: string): void {
  const [root, ...folders] = path.relative(home, path.dirname(target)).split(path.sep);
  if (!root || root === ".." || path.isAbsolute(root)) throw new Error(`Restore target outside its provider folder: ${target}`);
  let current = path.join(home, root);
  for (const folder of folders) {
    current = path.join(current, folder);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Restore target lies behind a linked folder: ${current}`);
  }
}

/** Writes a verified copy that appears under its name complete or not at all. */
function place(source: string, target: string, home: string, digest: string, time: Date): boolean {
  assertPlainFolders(home, target);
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

export interface RestoreResult {
  files: number; bytes: number;
  /** Whether the transcript itself was put back; false when the provider has it again. */
  restored: boolean;
  /** Other archived copies that are not a beginning of the restored one. */
  divergent: string[];
}

/** Restores one listed conversation; its transcript comes last, so an interrupted restore is listed again. */
export function restoreConversation(item: ArchivedConversation, options: RestoreOptions): RestoreResult {
  const result: RestoreResult = { files: 0, bytes: 0, restored: false, divergent: [] }, now = new Date();
  const restoreTranscript = (archived: string, target: string, others: readonly string[] = []): boolean => {
    if (fs.existsSync(target) || fs.existsSync(`${target}.zst`)) return false;
    const files = [archived, ...others].map(file => selectArchiveRepresentation(file, options));
    return withDecodedArchiveFiles(files, ([decoded, ...rest], assertStable) => {
      // Without this computer's checkpoint, the archive's own record of a plain copy still vouches for its bytes.
      const known = requirePublishedHistory(options.archiveRoot, archived, options) ?? readOriginalRecord(options.archiveRoot, archived);
      const reading = inspectJsonl(decoded!, true, known?.bytes);
      // The copy may have grown since, but it must still begin with everything this computer accepted.
      if (known?.bytes && reading.prefixDigest !== known.digest)
        throw new Error(`The archive copy no longer holds the history it was accepted with: ${archived}`);
      assertStable();
      // Claude deletes transcripts by age (30 days unless cleanupPeriodDays says otherwise): they start anew.
      const time = item.vendor === "codex" ? lastActivity(decoded!) ?? now : now;
      result.divergent.push(...others.filter((_, index) => !prefixMatches(decoded!, rest[index]!, Math.min(reading.bytes, fs.statSync(rest[index]!).size))));
      if (!place(decoded!, target, item.home, reading.publishableDigest, time)) return false;
      result.files++; result.bytes += reading.bytes; return true;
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
  result.restored = restoreTranscript(item.archived, item.target, item.others);
  return result;
}
