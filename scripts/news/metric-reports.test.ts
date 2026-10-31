import { test, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { syntheticMetricEvidence } from "./metric-reports";
import {
  storeMetricReport,
  listMetricReports,
} from "../../src/server/metric-report-store";
test("operator CLI verifies, exports and records a receipt without modifying frozen reports; capture requires consent", () => {
  fs.mkdirSync(path.resolve("TMP"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve("TMP/metrics-cli-")),
    database = path.join(root, "db.sqlite"),
    scope = { account: "synthetic-author", provider: "codex" };
  const run = (args: string[]) =>
    Bun.spawnSync(
      [process.execPath, "run", "scripts/news/metric-reports.ts", ...args],
      { cwd: path.resolve("."), stdout: "pipe", stderr: "pipe" },
    );
  try {
    const report = storeMetricReport(database, {
        scope,
        evidence: syntheticMetricEvidence(),
        appCommit: "synthetic",
      }),
      before = JSON.stringify(report);
    const verify = run([
      "verify",
      "--database",
      database,
      "--report",
      report.reportId,
    ]);
    expect(verify.exitCode, verify.stderr.toString()).toBe(0);
    const out = path.join(root, "public.json"),
      exported = run([
        "export",
        "--database",
        database,
        "--account",
        scope.account,
        "--provider",
        scope.provider,
        "--out",
        out,
      ]);
    expect(exported.exitCode, exported.stderr.toString()).toBe(0);
    expect(JSON.parse(fs.readFileSync(out, "utf8")).publications).toEqual([]);
    const indexBefore = fs.readFileSync(
      path.join(root, "local-state/metric-reports/index.json"),
      "utf8",
    );
    const invalid = run([
      "receipt",
      "--database",
      database,
      "--report",
      report.reportId,
      "--published-at",
      "2026-11-01",
      "--site-commit",
      "a".repeat(40),
      "--build-hash",
      "build",
    ]);
    expect(invalid.exitCode).not.toBe(0);
    expect(
      fs.readFileSync(
        path.join(root, "local-state/metric-reports/index.json"),
        "utf8",
      ),
    ).toBe(indexBefore);
    const receipt = run([
      "receipt",
      "--database",
      database,
      "--report",
      report.reportId,
      "--published-at",
      "2026-11-01T00:00:00Z",
      "--site-commit",
      "a".repeat(40),
      "--build-hash",
      "a".repeat(64),
    ]);
    expect(receipt.exitCode, receipt.stderr.toString()).toBe(0);
    expect(listMetricReports(database, scope).publications).toHaveLength(1);
    expect(listMetricReports(database, scope).reports[0]).toEqual(report);
    const capture = run([
      "capture",
      "--database",
      database,
      "--account",
      scope.account,
      "--provider",
      scope.provider,
      "--as-of",
      "2026-11-02T00:00:00Z",
    ]);
    expect(capture.exitCode).not.toBe(0);
    expect(capture.stderr.toString()).toContain("History access unavailable");
    expect(fs.existsSync(database)).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 30000);
