import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { previewStaticFile, startMetricsStaticPreview } from "./lib/metrics-preview-static";

const base = path.resolve(import.meta.dir, "../TMP/metrics-comparison");
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, "static-test-"));
fs.mkdirSync(path.join(root, "measurements/reports/example"), { recursive: true });
fs.writeFileSync(path.join(root, "index.html"), "<html><body>Existing homepage</body></html>");
fs.writeFileSync(path.join(root, "measurements/reports/example/index.html"), "<html><body>Frozen report</body></html>");
fs.writeFileSync(path.join(root, "measurements/reports/example/report.json"), '{"value":12}');
fs.writeFileSync(path.join(root, "private.sqlite"), "private");
fs.writeFileSync(path.join(root, ".env"), "private");
const server = startMetricsStaticPreview(root, "candidate");
afterAll(async () => {
  await server.close();
  if (path.dirname(root) === base && path.basename(root).startsWith("static-test-")) fs.rmSync(root, { recursive: true, force: true });
});

test("static comparison resolves report directories and public JSON, with no writes", async () => {
  expect((await fetch(server.url)).status).toBe(200);
  const report = await fetch(server.url + "/measurements/reports/example/");
  expect(await report.text()).toContain("Frozen report");
  expect(report.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");
  expect(await (await fetch(server.url + "/measurements/reports/example/report.json")).json()).toEqual({ value: 12 });
  expect((await fetch(server.url, { method: "POST" })).status).toBe(405);
  expect((await fetch(server.url, { method: "HEAD" })).status).toBe(200);
});

test("comparison confines paths and rejects private files and foreign hosts", async () => {
  for (const name of ["/../index.html", "/%2e%2e/index.html", "/x%5c..%5csecret.json", "/.env", "/private.sqlite", "/C:/secret.json", "/%ZZ"])
    expect(previewStaticFile(root, name)).toBeNull();
  expect((await server.fetch(new Request(server.url, { headers: { Host: "foreign.example" } }))).status).toBe(403);
});
