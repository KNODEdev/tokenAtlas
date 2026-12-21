import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const script = path.join(import.meta.dir, "confirm-components.ps1");
async function run(root: string, decision: string) {
  const child = Bun.spawn(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-StateDirectory", root, "-Decision", decision], { stdout: "ignore", stderr: "pipe" });
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (stderr) throw new Error(stderr);
  return code;
}
test("component consent runs before downloads, cancellation/corruption do not authorize, acceptance persists", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-components-"));
  try {
    const launcher = fs.readFileSync(path.join(import.meta.dir, "../../_dev.bat"), "utf8");
    expect(launcher.indexOf("confirm-components.ps1")).toBeLessThan(launcher.indexOf("call :install_bun"));
    expect(launcher.replaceAll("\r\n", "").includes("\n")).toBe(false);
    expect(await run(root, "decline")).toBe(1);
    expect(fs.existsSync(path.join(root, "component-access.json"))).toBe(false);
    fs.writeFileSync(path.join(root, "component-access.json"), "{");
    expect(await run(root, "decline")).toBe(1);
    fs.writeFileSync(path.join(root, "component-access.json"), JSON.stringify({version:true,componentsVersion:1,acceptedAt:new Date().toISOString()}));
    expect(await run(root, "decline")).toBe(1);
    fs.writeFileSync(path.join(root, "component-access.json"), JSON.stringify({version:1,componentsVersion:1,acceptedAt:"invalid"}));
    expect(await run(root, "decline")).toBe(1);
    expect(await run(root, "accept")).toBe(0);
    expect(await run(root, "decline")).toBe(0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}, 30_000);
