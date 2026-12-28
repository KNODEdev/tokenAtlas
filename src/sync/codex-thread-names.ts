import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { atomicArchiveWrite } from "./archive-publication";
import { withArchiveWriter } from "./archive-writers";
import { HOME_DIR, REPO_ROOT } from "../config/paths";

/**
 * Codex keeps the names of its threads outside the conversations, in one index beside them. A name
 * is one line and the last line of a thread wins, so the archive keeps every line it has ever seen.
 */
export const THREAD_NAMES_FILE = "session_index.jsonl";
interface NameLine { line: string; id: string; name: string }

function readNames(file: string): NameLine[] {
  let text: string;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  return text.split(/\r?\n/).flatMap(line => {
    try {
      const value = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      return typeof value?.id === "string" && typeof value.thread_name === "string" ? [{ line, id: value.id, name: value.thread_name }] : [];
    } catch { return []; } // A line Codex is still writing is taken whole by the next pass.
  });
}

/** Adds the names one Codex home gained since the last pass; names it dropped stay in the archive. */
export function archiveThreadNames(codexHome: string, archivedHome: string, archiveRoot: string): boolean {
  const destination = path.join(archivedHome, THREAD_NAMES_FILE);
  const missingLines = () => {
    const known = new Set(readNames(destination).map(entry => entry.line));
    return readNames(path.join(codexHome, THREAD_NAMES_FILE)).filter(entry => !known.has(entry.line));
  };
  if (!missingLines().length) return false;
  return withArchiveWriter(archiveRoot, () => {
    const added = missingLines();
    if (!added.length) return false;
    atomicArchiveWrite(destination, [...readNames(destination), ...added].map(entry => entry.line + "\n").join(""));
    return true;
  });
}

export function archivedThreadNames(archivedHome: string): Map<string, string> {
  return new Map(readNames(path.join(archivedHome, THREAD_NAMES_FILE)).map(entry => [entry.id, entry.name]));
}

/** The installed `codex`, from absolute PATH folders only: Windows would otherwise try the current folder first. */
export function installedCodex(searchPath = process.env.PATH ?? ""): string | null {
  const names = process.platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"];
  for (const folder of searchPath.split(path.delimiter).map(entry => entry.replace(/^"|"$/g, "")).filter(path.isAbsolute))
    for (const name of names) {
      const file = path.join(folder, name);
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
  return null;
}

const REPLY_MS = 20_000;
/**
 * Names restored threads through Codex's own local server: it ignores lines added to its index by
 * others. Nothing is sent to a model. Returns the threads that kept no name.
 */
export async function nameCodexThreads(codexHome: string, names: ReadonlyMap<string, string>,
  options: { command?: readonly string[]; userHome?: string } = {}): Promise<string[]> {
  if (!names.size) return [];
  // Codex runs what the configuration of its home names, so another account's home is never opened as this one.
  // Codex gets the resolved folder that was checked, so a link changed meanwhile leads nowhere else.
  const home = fs.realpathSync(codexHome), relative = path.relative(fs.realpathSync(options.userHome ?? HOME_DIR), home);
  const installed = options.command ? null : installedCodex();
  if (!relative || relative.split(path.sep)[0] === ".." || path.isAbsolute(relative) || !options.command && !installed) return [...names.keys()];
  const windows = process.platform === "win32";
  // A .cmd launcher starts only through a shell; the quoted path is the installed file found above.
  const shell = windows && !!installed && /\.cmd$/i.test(installed);
  const [file, ...args] = options.command ?? [shell ? `"${installed}"` : installed!, "app-server"];
  const child = spawn(file!, args, { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, shell,
    env: { ...process.env, CODEX_HOME: home, NoDefaultCurrentDirectoryInExePath: "1" } });
  const waiting = new Map<number, (accepted: boolean) => void>();
  const stop = () => { for (const settle of waiting.values()) settle(false); waiting.clear(); };
  let pending = "", next = 0, ended = false;
  child.once("error", () => { ended = true; stop(); }); child.once("close", () => { ended = true; stop(); });
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (pending + chunk).split("\n"); pending = lines.pop()!;
    for (const line of lines) {
      let reply: { id?: number; result?: unknown };
      try { reply = JSON.parse(line); } catch { continue; }
      const settle = waiting.get(reply.id!);
      if (settle) { waiting.delete(reply.id!); settle(reply.result !== undefined); }
    }
  });
  const call = (method: string, params: unknown) => new Promise<boolean>(resolve => {
    if (ended) return resolve(false);
    const id = ++next, timer = setTimeout(() => { waiting.delete(id); resolve(false); }, REPLY_MS);
    waiting.set(id, accepted => { clearTimeout(timer); resolve(accepted); });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
  const unnamed: string[] = [];
  try {
    const ready = await call("initialize", { clientInfo: { name: "tokenatlas-restore", version: "1" } });
    if (ready) child.stdin.write('{"method":"initialized"}\n');
    for (const [threadId, name] of names) if (!ready || !await call("thread/name/set", { threadId, name })) unnamed.push(threadId);
    return unnamed;
  } finally {
    child.stdin.end();
    // The shell would leave the server it started behind.
    if (windows && child.pid && !ended) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { windowsHide: true });
    else child.kill();
  }
}
