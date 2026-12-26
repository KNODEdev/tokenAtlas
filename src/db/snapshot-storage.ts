import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

/**
 * Asks Windows to store a published snapshot compressed (NTFS LZX, about one sixth of its size). The
 * file keeps its name, size, time and bytes for every reader, and Windows expands it again on a write,
 * so recovery needs no other path. It runs apart from the caller at low priority; a file system that
 * cannot do it, or a file in use, leaves the snapshot as it was.
 */
export function compactSnapshotStorage(databasePath: string): void {
  if (process.platform !== "win32" || process.env.NODE_ENV === "test") return;
  try {
    const tool = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "compact.exe");
    const child = spawn(tool, ["/C", "/EXE:LZX", databasePath], { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    child.unref();
  } catch { /* The snapshot is valid either way. */ }
}
