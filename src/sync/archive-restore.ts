import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { archiveSourceIdentity, compressedArchiveSource, jsonlArchiveSource } from "../shared/archive-codec-path";
import { archiveRepresentations, prefixMatches, selectArchiveRepresentation, withDecodedArchiveFiles } from "../ingest/archive-codec";
import { readOriginalRecord } from "./archive-originals";
import { requirePublishedHistory } from "./archive-publication";
import { fileDigest, fileStamp, inspectJsonl } from "./jsonl-inspection";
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
/** One archived copy under its plain name (the file itself may be packed) and the provider file it was made from. */
export interface ArchivedCopy { archived: string; target: string }
export interface ArchivedConversation {
  vendor: "codex" | "claude"; id: string; name: string | null; project: string; startedOn: string | null; subagent: boolean;
  /** A provider that moves a conversation leaves a copy in each folder; the folder it shows comes first. */
  copies: ArchivedCopy[];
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

const onWantedDay = (filter: RestoreFilter, day: string | null) =>
  (!filter.from || !!day && day >= filter.from) && (!filter.to || !!day && day <= filter.to);
const ofWantedProject = (filter: RestoreFilter, projects: readonly string[]) =>
  !filter.project || projects.some(project => project.toLowerCase().includes(filter.project!.toLowerCase()));

export async function listArchivedConversations(options: RestoreOptions, filter: RestoreFilter = {}): Promise<RestoreListing> {
  type Found = Pick<ArchivedConversation, "vendor" | "id" | "startedOn" | "home"> & { copies: Array<ArchivedCopy & { folder: string }> };
  const found = new Map<string, Found>();
  const wantedId = (id: string) => !filter.ids?.length || filter.ids.some(prefix => id.startsWith(prefix.toLowerCase()));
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
        if (!match || !id || !wantedId(id) || !onWantedDay(filter, match[1]!)) continue;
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
      // The longest copy describes the conversation; which one is restored is decided from the files as they are then.
      const lengths = copies.length > 1 ? await Promise.all(copies.map(copy => historyBytes(copy.archived))) : [0];
      const longest = copies[lengths.indexOf(Math.max(...lengths))]!, stored = archiveRepresentations(longest.archived);
      if (!stored.length) continue;
      // An unreadable copy stays listed: its restore names the fault.
      const head = await readHead(stored[0]!).catch(() => ""), project = firstText(head, "cwd") ?? longest.folder;
      const startedOn = item.vendor === "claude" ? localDay(firstText(head, "timestamp")) : item.startedOn;
      const subagent = item.vendor === "codex" && /^[^\n]*"(?:source":\{"subagent"|parent_thread_id":")/.test(head);
      if (!onWantedDay(filter, startedOn) || !ofWantedProject(filter, [project, ...copies.map(copy => copy.folder)])) continue;
      if (subagent && !filter.subagents && !filter.ids?.length) { subagents++; continue; }
      conversations.push({ ...known, startedOn, project, subagent, name: names.get(item.home)?.get(item.id) ?? null,
        copies: copies.map(({ archived, target }) => ({ archived, target })), storedBytes: Math.max(...stored.map(file => fs.statSync(file).size)) });
    }
  }));
  return { conversations: conversations.sort((a, b) => (a.startedOn ?? "").localeCompare(b.startedOn ?? "") || a.id.localeCompare(b.id)),
    present, subagents };
}

/** The first or last part of an unpacked transcript. */
function part(file: string, end: "head" | "tail"): string {
  const size = fs.statSync(file).size, bytes = Buffer.alloc(Math.min(size, HEAD_BYTES)), descriptor = fs.openSync(file, "r");
  try { fs.readSync(descriptor, bytes, 0, bytes.length, end === "head" ? 0 : size - bytes.length); } finally { fs.closeSync(descriptor); }
  return bytes.toString("utf8");
}
/** The time of the last record, so that Codex lists the thread where it was. */
function lastActivity(file: string): Date | null {
  const date = new Date([...part(file, "tail").matchAll(/"timestamp":"([^"]+)"/g)].at(-1)?.[1] ?? NaN);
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

/** Writes a verified copy that appears under its name complete or not at all. `ready` is asked last, after the copying. */
function place(source: string, target: string, home: string, digest: string, time: Date, ready = () => true): boolean {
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
    assertPlainFolders(home, target);
    if (!ready()) return false;
    // A hard link, unlike a rename, fails when the provider created the file in the meantime.
    try { fs.linkSync(staged, target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    return true;
  } finally { fs.rmSync(staged, { force: true }); }
}

export interface RestoreResult {
  files: number; bytes: number;
  /** The transcript that was put back; null when the provider has the conversation again. */
  target: string | null;
  /** Other archived copies that are not a beginning of the restored one. */
  divergent: string[];
  /** Copies passed over because they cannot be read or lost accepted history. */
  refused: Array<{ archived: string; reason: string }>;
}

/** Reads a decoded copy in full. It may have grown, but it must still begin with everything this computer accepted. */
function inspectCopy(archived: string, decoded: string, options: RestoreOptions): { bytes: number; digest: string } {
  // Without this computer's checkpoint, the archive's own record of a plain copy still vouches for its bytes.
  const known = requirePublishedHistory(options.archiveRoot, archived, options) ?? readOriginalRecord(options.archiveRoot, archived);
  const reading = inspectJsonl(decoded, true, known?.bytes);
  if (known?.bytes && reading.prefixDigest !== known.digest)
    throw new Error(`The archive copy no longer holds the history it was accepted with: ${archived}`);
  return { bytes: reading.bytes, digest: reading.publishableDigest };
}

/**
 * The longest usable copy, and the provider file it returns to. A damaged copy is reported and does not stand in
 * the way of a good one.
 */
function chooseCopy(item: ArchivedConversation, options: RestoreOptions, filter: RestoreFilter,
  refused: RestoreResult["refused"]): ArchivedCopy & { divergent: string[] } {
  if (item.copies.length === 1) return { ...item.copies[0]!, divergent: [] };
  const usable: Array<{ copy: ArchivedCopy; file: string; bytes: number }> = [];
  for (const copy of item.copies) {
    try {
      const file = selectArchiveRepresentation(copy.archived, options);
      usable.push({ copy, file, bytes: withDecodedArchiveFiles([file], ([decoded]) => inspectCopy(copy.archived, decoded!, options).bytes, false, options) });
    } catch (error) { refused.push({ archived: copy.archived, reason: error instanceof Error ? error.message : String(error) }); }
  }
  if (!usable.length) throw new Error(refused.map(copy => copy.reason).join("; "));
  usable.sort((a, b) => b.bytes - a.bytes);
  return withDecodedArchiveFiles(usable.map(({ file }) => file), decoded => {
    const longest = usable[0]!.copy, same = usable.filter(({ bytes }, index) => prefixMatches(decoded[0]!, decoded[index]!, bytes)).map(({ copy }) => copy);
    const head = part(decoded[0]!, "head"), claude = item.vendor === "claude";
    // The listing may have matched a copy that is damaged or holds another history.
    if (!onWantedDay(filter, claude ? localDay(firstText(head, "timestamp")) : item.startedOn)
      || !ofWantedProject(filter, [firstText(head, "cwd") ?? "", ...claude ? same.map(copy => path.basename(path.dirname(copy.target))) : []]))
      throw new Error(`The usable copy lies outside the filter; choose the conversation with --id: ${longest.archived}`);
    return { archived: longest.archived, divergent: usable.filter(({ copy }) => !same.includes(copy)).map(({ copy }) => copy.archived),
      // Codex moves a thread whole, so it returns to the folder Codex shows. A copy that is not its beginning
      // keeps that folder: the next copy pass would refuse another history there.
      target: claude ? longest.target : item.copies.find(copy => same.includes(copy))!.target };
  }, false, options);
}

/** Whether the provider has the conversation again, in any folder it uses: a listing is old by the end of a long restore. */
function presentAgain(item: ArchivedConversation): boolean {
  const names = [...new Set(item.copies.map(copy => path.basename(copy.target)))], folders = new Set(item.copies.map(copy => path.dirname(copy.target)));
  if (item.vendor === "codex") {
    folders.add(path.join(item.home, "archived_sessions"));
    for (const name of names) folders.add(path.join(item.home, "sessions", ...CODEX_FILE.exec(name)![1]!.split("-")));
  } else for (const projects of new Set([...folders].map(folder => path.dirname(folder))))
    for (const project of entries(projects)) folders.add(path.join(projects, project.name));
  return [...folders].some(folder => names.some(name => fs.existsSync(path.join(folder, name)) || fs.existsSync(path.join(folder, `${name}.zst`))));
}

/** Restores one listed conversation; its transcript comes last, so an interrupted restore is listed again. */
export function restoreConversation(item: ArchivedConversation, options: RestoreOptions, filter: RestoreFilter = {}): RestoreResult {
  const result: RestoreResult = { files: 0, bytes: 0, target: null, divergent: [], refused: [] }, now = new Date();
  if (presentAgain(item)) return result;
  const restoreTranscript = ({ archived, target }: ArchivedCopy, ready = () => !fs.existsSync(target) && !fs.existsSync(`${target}.zst`)): boolean => ready()
    && withDecodedArchiveFiles([selectArchiveRepresentation(archived, options)], ([decoded], assertStable) => {
      const reading = inspectCopy(archived, decoded!, options);
      // Claude deletes transcripts by age (30 days unless cleanupPeriodDays says otherwise): they start anew.
      const time = item.vendor === "codex" ? lastActivity(decoded!) ?? now : now;
      assertStable();
      if (!place(decoded!, target, item.home, reading.digest, time, ready)) return false;
      result.files++; result.bytes += reading.bytes; return true;
    }, false, options);
  const stamps = () => item.copies.flatMap(copy => archiveRepresentations(copy.archived)).map(file => `${file} ${fileStamp(file)}`).join("\n");
  const before = stamps(), { divergent, ...chosen } = chooseCopy(item, options, filter, result.refused);
  if (item.vendor === "claude") {
    // Subagents and saved tool results live in a folder named after the conversation.
    const from = chosen.archived.slice(0, -".jsonl".length), to = chosen.target.slice(0, -".jsonl".length), done = new Set<string>();
    for (const file of filesBelow(from)) {
      if (ARTEFACT.test(path.basename(file))) continue;
      const archived = archiveSourceIdentity(file), target = path.join(to, path.relative(from, archived));
      if (done.has(archived)) continue;
      done.add(archived);
      if (jsonlArchiveSource(file)) restoreTranscript({ archived, target });
      else if (!fs.existsSync(target) && place(file, target, item.home, fileDigest(file), now)) { result.files++; result.bytes += fs.statSync(target).size; }
    }
  }
  const placed = restoreTranscript(chosen, () => {
    if (stamps() !== before) throw new Error(`The archive copies changed during the restore; run it again: ${chosen.archived}`);
    return !presentAgain(item);
  });
  if (placed) { result.target = chosen.target; result.divergent = divergent; }
  return result;
}

/** Restores conversations one by one. Returns, by provider folder, the names of the threads put back now: one the provider has again keeps its own. */
export function restoreConversations(items: readonly ArchivedConversation[], options: RestoreOptions, filter: RestoreFilter,
  report: (item: ArchivedConversation, outcome: RestoreResult | Error) => void): Map<string, Map<string, string>> {
  const names = new Map<string, Map<string, string>>();
  for (const item of items) {
    let outcome: RestoreResult | Error;
    try { outcome = restoreConversation(item, options, filter); }
    catch (error) { outcome = error instanceof Error ? error : new Error(String(error)); }
    if (item.name && !(outcome instanceof Error) && outcome.target)
      names.set(item.home, (names.get(item.home) ?? new Map<string, string>()).set(item.id, item.name));
    report(item, outcome);
  }
  return names;
}
