import { test, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { syntheticMetricEvidence } from "../../scripts/news/metric-reports";
import {
  storeMetricReport,
  metricReportRoot,
  verifyMetricReport,
  latestMetricReportEntry,
} from "./metric-report-store";

test("two years of daily editions share frozen weekly evidence without database copies", () => {
  fs.mkdirSync(path.resolve("TMP"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve("TMP/metrics-retention-")),
    db = path.join(root, "db.sqlite"),
    scope = { account: "synthetic", provider: "codex" };
  try {
    const start = Date.parse("2024-01-01T00:00:00Z"),
      day = 86400000;
    const windows = Array.from({ length: 115 }, (_, i) => ({
      id: `weekly-${i}`,
      start: new Date(start + i * 7 * day).toISOString(),
      end: new Date(start + (i * 7 + 6) * day).toISOString(),
      plan: "synthetic",
      price: 100,
      priceVersion: "version",
      apiUsd: 100,
      observedPp: 25,
      lowerBound: false,
      reasons: [],
      context: "same",
    }));
    let first = "",
      last = "";
    for (let i = 60; i < 790; i++) {
      const asOf = new Date(start + i * day).toISOString(),
        e = syntheticMetricEvidence(asOf);
      e.capacity = windows.filter(
        (w) =>
          w.start >= new Date(start + (i - 60) * day).toISOString() &&
          w.end <= asOf,
      );
      const report = storeMetricReport(db, {
        scope,
        evidence: e,
        appCommit: "synthetic",
        reconstruction: true,
      });
      first ||= report.reportId;
      last = report.reportId;
    }
    const store = metricReportRoot(db),
      chunks = fs.readdirSync(path.join(store, "chunks")),
      files = fs
        .readdirSync(store, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile());
    const bytes = files.reduce(
      (n, f) => n + fs.statSync(path.join(f.parentPath, f.name)).size,
      0,
    );
    expect(fs.readdirSync(path.join(store, "reports"))).toHaveLength(730);
    expect(chunks.length).toBeLessThan(120);
    expect(bytes).toBeLessThan(8_000_000);
    expect(fs.existsSync(db)).toBe(false);
    expect(verifyMetricReport(db, first).valid).toBe(true);
    expect(verifyMetricReport(db, last).valid).toBe(true);
    expect(latestMetricReportEntry(db, scope)!.reportId).toBe(last);
    console.log(
      JSON.stringify({
        metricRetention: { days: 730, chunks: chunks.length, bytes },
      }),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 120000);
