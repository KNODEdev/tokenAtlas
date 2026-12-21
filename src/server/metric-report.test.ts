import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syntheticMetricEvidence } from "../../scripts/news/metric-reports";
import {
  evaluateMetricEvidence,
  selectMetricSpeedCohort,
} from "../shared/metric-report-method";
import {
  listMetricReports,
  storeMetricReport,
  readMetricReport,
  verifyMetricReport,
  exportMetricPackage,
  metricReportRoot,
  metricHash,
  recordMetricPublication,
  withMetricCaptureLock,
} from "./metric-report-store";
import { handleMetricReports } from "./metric-report-read";
import type { AppContext } from "./app-context-types";
const scope = { account: "private@example.invalid", provider: "codex" };
function fixture(run: (db: string) => void) {
  fs.mkdirSync(path.resolve("TMP"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve("TMP/metric-test-"));
  try {
    run(path.join(root, "results.sqlite"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
describe("frozen metrics", () => {
  test("100 USD at 25 pp is 400 USD/window, one monthly multiplier and dated price", () => {
    const e = syntheticMetricEvidence(),
      [cap, speed, time] = evaluateMetricEvidence(e);
    expect(cap!.value).toBeCloseTo((400 * (30.4375 / 7)) / 100, 12);
    expect(cap!.counts.current).toBe(3);
    expect(cap!.comparable).toBe(true);
    expect(speed!.value).toBe(200);
    expect(speed!.previous).toBe(100);
    expect(speed!.change).toBe(100);
    expect(time!.value).toBe(0.5);
    expect(time!.p90).toBe(0.5);
    expect(time!.change).toBe(-50);
  });
  test("TTFT merges exact frequencies, valid zero stays zero, absent stays null", () => {
    const e = syntheticMetricEvidence();
    e.speed.current.firstToken = {
      turns: 100,
      histogram: [
        [0, 1],
        [1000, 98],
        [9000, 1],
      ],
    };
    expect(evaluateMetricEvidence(e)[2]!.value).toBe(1);
    e.speed.current.firstToken = { turns: 40, histogram: [[0, 40]] };
    expect(evaluateMetricEvidence(e)[2]!.value).toBe(0);
    e.speed.current.firstToken = { turns: 40, histogram: [] };
    expect(evaluateMetricEvidence(e)[2]!.value).toBeNull();
  });
  test("sample, coverage, zero prices, lower bounds and cohort changes withhold comparisons", () => {
    for (const change of ["sample", "coverage", "cohort", "price", "lower"]) {
      const e = syntheticMetricEvidence();
      if (change === "sample") e.speed.current.longCalls = 29;
      if (change === "coverage") e.speed.previous.timedCalls = 20;
      if (change === "cohort")
        e.speed.previous.context = "old-effort-promo-price";
      if (change === "price") e.capacity.forEach((w) => (w.price = 0));
      if (change === "lower") e.capacity.forEach((w) => (w.lowerBound = true));
      const m =
        evaluateMetricEvidence(e)[
          change === "price" || change === "lower" ? 0 : 1
        ]!;
      expect(m.change).toBeNull();
      expect(m.comparable).toBe(false);
    }
  });
  test("mixed dated prices, promotions and models do not pool; duplicate windows do not increase n", () => {
    const e = syntheticMetricEvidence();
    e.capacity.push({ ...e.capacity[0]! });
    expect(evaluateMetricEvidence(e)[0]!.counts.current).toBe(3);
    e.capacity[1]!.context = "different-promotion";
    expect(evaluateMetricEvidence(e)[0]!.value).toBeNull();
  });
  test("idempotency, immutable corrections, restarts, latest by period and independent verification", () =>
    fixture((db) => {
      const e = syntheticMetricEvidence("2026-10-30T00:00:00.000Z"),
        a = storeMetricReport(db, { scope, evidence: e });
      const bytes = fs.readFileSync(
        path.join(metricReportRoot(db), "reports", `${a.reportId}.json`),
        "utf8",
      );
      const again = storeMetricReport(db, {
        scope,
        evidence: e,
        now: "2099-01-01T00:00:00Z",
      });
      expect(again.reportId).toBe(a.reportId);
      expect(listMetricReports(db, scope).reports.length).toBe(1);
      const current = storeMetricReport(db, {
        scope,
        evidence: syntheticMetricEvidence(),
      });
      e.speed.current.longOut += 1000;
      const correction = storeMetricReport(db, {
        scope,
        evidence: e,
        reason: "late_data",
      });
      expect(correction.supersedes).toBe(a.reportId);
      expect(correction.revision).toBe(2);
      expect(listMetricReports(db, scope).latest).toBe(current.reportId);
      expect(
        fs.readFileSync(
          path.join(metricReportRoot(db), "reports", `${a.reportId}.json`),
          "utf8",
        ),
      ).toBe(bytes);
      expect(verifyMetricReport(db, a.reportId).valid).toBe(true);
      expect(readMetricReport(db, correction.reportId)!.correctionReason).toBe(
        "late_data",
      );
    }));
  test("preparing and interrupted writes preserve latest; corrupted frozen evidence fails verification", () =>
    fixture((db) => {
      const e = syntheticMetricEvidence(),
        a = storeMetricReport(db, { scope, evidence: e });
      e.preparation.speed = true;
      expect(() => storeMetricReport(db, { scope, evidence: e })).toThrow(
        "preparing",
      );
      expect(listMetricReports(db, scope).latest).toBe(a.reportId);
      e.preparation.speed = false;
      e.speed.current.longOut++;
      const index = path.join(metricReportRoot(db), "index.json");
      fs.renameSync(index, index + ".safe");
      fs.mkdirSync(index);
      expect(() => storeMetricReport(db, { scope, evidence: e })).toThrow();
      fs.rmdirSync(index);
      fs.renameSync(index + ".safe", index);
      expect(listMetricReports(db, scope).latest).toBe(a.reportId);
      fs.writeFileSync(
        path.join(metricReportRoot(db), "evidence", `${a.evidenceHash}.json`),
        "{}",
      );
      expect(() => verifyMetricReport(db, a.reportId)).toThrow();
    }));
  test("public export uses allowlist; publication receipt never mutates an edition", () =>
    fixture((db) => {
      const e = syntheticMetricEvidence(),
        a = storeMetricReport(db, { scope, evidence: e });
      const reportFile = path.join(
          metricReportRoot(db),
          "reports",
          `${a.reportId}.json`,
        ),
        raw = JSON.parse(fs.readFileSync(reportFile, "utf8"));
      raw.account = "SECRET";
      fs.writeFileSync(reportFile, JSON.stringify(raw));
      expect(() => exportMetricPackage(db, scope)).toThrow();
      fs.writeFileSync(reportFile, JSON.stringify(a));
      const out = exportMetricPackage(db, scope);
      expect(JSON.stringify(out)).not.toContain(scope.account);
      expect(JSON.stringify(out)).not.toContain('"histogram":');
      expect(JSON.stringify(out)).not.toContain("publishedAt");
      recordMetricPublication(db, {
        reportId: a.reportId,
        publishedAt: "2026-11-01T00:00:00Z",
        siteCommit: "a".repeat(40),
        buildHash: metricHash("build"),
      });
      expect(exportMetricPackage(db, scope).publications.length).toBe(1);
      expect(readMetricReport(db, a.reportId)).toEqual(a);
    }));
  test("GET only reads local editions and enforces selected account ownership", () =>
    fixture((db) => {
      const report = storeMetricReport(db, {
          scope,
          evidence: syntheticMetricEvidence(),
        }),
        ctx = { dbPath: db } as AppContext;
      const before = fs.readFileSync(
        path.join(metricReportRoot(db), "index.json"),
        "utf8",
      );
      expect(
        handleMetricReports(
          ctx,
          new URL(
            `http://local/api/metric-report?account=other&provider=codex&reportId=${report.reportId}`,
          ),
        ).status,
      ).toBe(404);
      expect(
        handleMetricReports(
          ctx,
          new URL(
            `http://local/api/metric-report?account=${scope.account}&provider=codex`,
          ),
        ).status,
      ).toBe(200);
      expect(
        fs.readFileSync(path.join(metricReportRoot(db), "index.json"), "utf8"),
      ).toBe(before);
    }));
});

test("A to B to A is a third immutable revision; orphan retry keeps its original edition", () =>
  fixture((db) => {
    const a = syntheticMetricEvidence();
    const first = storeMetricReport(db, { scope, evidence: a });
    const b = syntheticMetricEvidence();
    b.speed.current.longOut++;
    const second = storeMetricReport(db, { scope, evidence: b });
    const third = storeMetricReport(db, { scope, evidence: a });
    expect(third.revision).toBe(3);
    expect(third.reportId).not.toBe(first.reportId);
    expect(third.supersedes).toBe(second.reportId);
    const indexFile = path.join(metricReportRoot(db), "index.json"),
      index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    index.entries.pop();
    fs.writeFileSync(indexFile, JSON.stringify(index));
    const retried = storeMetricReport(db, {
      scope,
      evidence: a,
      now: "2099-01-01T00:00:00Z",
    });
    expect(retried).toEqual(third);
  }));
test("writer ownership blocks overlapping capture and receipt; dead writer lock recovers", () =>
  fixture((db) => {
    const e = syntheticMetricEvidence(),
      report = storeMetricReport(db, { scope, evidence: e }),
      lock = path.join(metricReportRoot(db), "writer.lock");
    fs.writeFileSync(lock, String(process.pid));
    expect(() => storeMetricReport(db, { scope, evidence: e })).toThrow("busy");
    expect(() =>
      recordMetricPublication(db, {
        reportId: report.reportId,
        publishedAt: new Date().toISOString(),
        siteCommit: "site",
        buildHash: "hash",
      }),
    ).toThrow("busy");
    fs.writeFileSync(lock, "2147483646");
    expect(storeMetricReport(db, { scope, evidence: e }).reportId).toBe(
      report.reportId,
    );
  }));

test("capture lock spans the frozen snapshot and publication across awaits", async () => {
  fs.mkdirSync(path.resolve("TMP"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve("TMP/metrics-race-")),
    db = path.join(root, "db.sqlite");
  try {
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r)),
      order: string[] = [];
    const a = withMetricCaptureLock(db, async () => {
      order.push("A frozen");
      await barrier;
      order.push("A published");
    });
    await expect(
      withMetricCaptureLock(db, async () => {
        order.push("B frozen");
      }),
    ).rejects.toThrow("busy");
    release();
    await a;
    await withMetricCaptureLock(db, async () => {
      order.push("B frozen");
      order.push("B published");
    });
    expect(order).toEqual([
      "A frozen",
      "A published",
      "B frozen",
      "B published",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("TTFT-only population context can withhold its trend while throughput remains comparable", () => {
  const e = syntheticMetricEvidence();
  e.speed.current.ttftContext = "changed-ttft-only-plan";
  e.speed.previous.ttftContext = "previous-ttft-only-plan";
  const results = evaluateMetricEvidence(e);
  expect(results[1]!.comparable).toBe(true);
  expect(results[2]!.comparable).toBe(false);
  expect(results[2]!.change).toBeNull();
});

test("default picks most-used measurable model across execution cohorts then its leading mode", () => {
  const rows = [
    {
      model: "A",
      speed: "standard",
      effort: "high",
      total: { calls: 50, long_calls: 40 },
    },
    {
      model: "A",
      speed: "fast",
      effort: "high",
      total: { calls: 50, long_calls: 40 },
    },
    {
      model: "B",
      speed: "standard",
      effort: "high",
      total: { calls: 80, long_calls: 60 },
    },
  ];
  expect(selectMetricSpeedCohort(rows)?.model).toBe("A");
  expect(selectMetricSpeedCohort(rows)?.speed).toBe("standard");
});

test("an undated catalog price remains metadata and cannot qualify historical capacity", () => {
  const evidence = syntheticMetricEvidence();
  for (const window of evidence.capacity) {
    window.priceFrom = null;
    window.priceVersion = "origin";
    window.priceSource = "synthetic catalog";
  }
  const capacity = evaluateMetricEvidence(evidence)[0]!;
  expect(capacity.value).toBeNull();
  expect(capacity.previous).toBeNull();
  expect(capacity.quality).toBe("missing");
  expect(capacity.comparable).toBe(false);
  expect(capacity.change).toBeNull();
  expect(capacity.reasons).toContain("missing_dated_price_basis");
  expect(capacity.exclusions?.missing_dated_price_basis).toBe(3);
  expect(capacity.price).toEqual({
    monthlyUsd: 100,
    currency: "USD",
    effectiveFrom: null,
    source: "synthetic catalog",
    kind: "catalog",
  });
});

test("history breaks on changed frozen contexts even when adjacent reports compare internally", () =>
  fixture((db) => {
    const editions = [
      { day: "01", capacity: "counter-a", speed: "plan-a", ttft: "ttft-a" },
      { day: "02", capacity: "counter-a", speed: "plan-a", ttft: "ttft-a" },
      { day: "03", capacity: "counter-b", speed: "plan-b", ttft: "ttft-a" },
      { day: "04", capacity: "counter-b", speed: "plan-b", ttft: "ttft-b" },
    ].map((terms, index) => {
      const evidence = syntheticMetricEvidence(
        `2026-11-${terms.day}T00:00:00.000Z`,
      );
      for (const window of evidence.capacity) {
        window.context = terms.capacity;
        window.modelMix = [{ model: evidence.cohort.model!, tokens: 100 }];
      }
      for (const period of Object.values(evidence.speed)) {
        period.context = terms.speed;
        period.ttftContext = terms.ttft;
        period.longOut *= index + 1;
      }
      const report = storeMetricReport(db, { scope, evidence });
      expect(
        report.metrics.every(
          (metric) => metric.quality === "ready" && metric.comparable,
        ),
      ).toBe(true);
      return report;
    });
    const history = listMetricReports(db, scope).history;
    expect(exportMetricPackage(db, scope).history).toEqual(history);
    for (const series of history.series) {
      const change = series.metric === "ttft" ? 3 : 2;
      expect(series.latest[1]!.connectFrom).toBe(editions[0]!.reportId);
      expect(series.latest[change]!.connectFrom).toBeNull();
      expect(series.latest[change]!.breakReasons).toEqual(["cohort"]);
      const stable = series.metric === "ttft" ? 2 : 3;
      expect(series.latest[stable]!.connectFrom).toBe(
        editions[stable - 1]!.reportId,
      );
    }

    const indexPath = path.join(metricReportRoot(db), "index.json");
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    const legacyId = editions[1]!.reportId;
    delete index.entries.find(
      (entry: { reportId: string }) => entry.reportId === legacyId,
    ).historyContexts;
    fs.writeFileSync(indexPath, JSON.stringify(index));
    for (const series of listMetricReports(db, scope).history.series) {
      expect(series.latest[1]).toEqual({
        reportId: legacyId,
        connectFrom: null,
        breakReasons: ["unknown"],
      });
      expect(series.latest[2]!.connectFrom).toBeNull();
      expect(series.latest[2]!.breakReasons).toContain("unknown");
    }
    for (const report of editions) {
      expect(readMetricReport(db, report.reportId)).toEqual(report);
      verifyMetricReport(db, report.reportId);
    }
  }));
