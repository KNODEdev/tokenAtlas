import { expect, test } from "bun:test";
import {
  metricPeriods,
  type MetricReport,
  type MetricResult,
} from "./metric-report";
import {
  buildMetricHistory,
  type MetricHistoryContexts,
} from "./metric-report-history";

function report(day: number, revision = 1, datasetId = "author"): MetricReport {
  const reportAsOf = new Date(Date.UTC(2026, 10, day)).toISOString();
  const speed: MetricResult = {
    metric: "throughput",
    unit: "tok/s",
    cohort: {
      provider: "codex",
      model: "model-a",
      mode: "standard",
      effort: "high",
      plan: "pro",
      funding: "subscription",
      timing: "client turn",
    },
    basis: "throughput",
    value: 100,
    previous: null,
    change: null,
    p90: null,
    counts: { current: 40, previous: 0, accounts: 1 },
    coverage: { current: 1, previous: null },
    quality: "ready",
    preparation: "ready",
    comparable: false,
    reasons: ["comparison_unavailable"],
    priceBasis: null,
    rateCardVersion: "rates-a",
  };
  return {
    schemaVersion: 1,
    methodVersion: "metrics-1",
    datasetId,
    reportId: `${datasetId}-${day}-${revision}`,
    revision,
    supersedes: revision === 1 ? null : `${datasetId}-${day}-${revision - 1}`,
    correctionReason: null,
    changedMetrics: [],
    reportAsOf,
    generatedAt: reportAsOf,
    reconstruction: false,
    periods: metricPeriods(reportAsOf),
    sourceRevision: "source",
    sourceWatermarks: { capacity: null, speed: null, ttft: null },
    metrics: [
      {
        ...structuredClone(speed),
        metric: "capacity",
        unit: "api_usd_per_plan_usd",
        cohort: {
          ...speed.cohort,
          model: null,
          mode: "aggregate",
          effort: null,
        },
        value: 4,
        priceBasis: "price-1",
        price: {
          monthlyUsd: 100,
          currency: "USD",
          effectiveFrom: "2026-01-01",
          source: null,
          kind: "catalog",
        },
        modelMix: [
          { model: "model-a", share: 0.7 },
          { model: "model-b", share: 0.3 },
        ],
      },
      speed,
      { ...structuredClone(speed), metric: "ttft", unit: "seconds", value: 0 },
    ],
    appCommit: "app",
    evidenceHash: "evidence",
    contentHash: "frozen",
  };
}

const capacity = (r: MetricReport) => r.metrics[0]!;
function projectWithKnownContexts(reports: readonly MetricReport[]) {
  const context: MetricHistoryContexts = {
    capacity: "capacity-a",
    throughput: "speed-a",
    ttft: "ttft-a",
  };
  return buildMetricHistory(
    reports,
    new Map(reports.map((r) => [r.reportId, context])),
  );
}

test("picks original and latest only within the same dataset and complete periods", () => {
  const first = report(1),
    corrected = report(1, 3),
    next = report(2),
    other = report(1, 1, "other");
  const altered = report(1, 2);
  altered.periods.previousSpeed.from = "2026-10-01T00:00:00.000Z";
  const reports = [next, corrected, other, altered, first];
  const before = structuredClone(reports);
  const history = projectWithKnownContexts(reports);
  expect(history).toEqual(projectWithKnownContexts([...reports].reverse()));
  expect(reports).toEqual(before);
  for (const series of history.series) {
    expect(series.original.map((p) => p.reportId)).toContain(first.reportId);
    expect(series.original.map((p) => p.reportId)).not.toContain(
      corrected.reportId,
    );
    expect(series.latest.map((p) => p.reportId)).toContain(corrected.reportId);
    expect(series.latest.map((p) => p.reportId)).not.toContain(first.reportId);
    expect(series.original.map((p) => p.reportId)).toContain(altered.reportId);
    expect(series.latest.map((p) => p.reportId)).toContain(other.reportId);
    expect(series.latest.at(-1)!.reportId).toBe(next.reportId);
    expect(
      series.latest.filter((p) => p.breakReasons.includes("dataset")),
    ).not.toBeEmpty();
  }
});

test("connects consecutive rolling windows, including exact zero and aggregate capacity", () => {
  const a = report(1),
    b = report(2);
  capacity(b).modelMix!.reverse();
  const history = projectWithKnownContexts([a, b]);
  expect(history.series.map((s) => s.metric)).toEqual([
    "capacity",
    "throughput",
    "ttft",
  ]);
  for (const series of history.series) {
    expect(series.original).toEqual([
      { reportId: a.reportId, connectFrom: null, breakReasons: [] },
      { reportId: b.reportId, connectFrom: a.reportId, breakReasons: [] },
    ]);
    expect(series.latest).toEqual(series.original);
  }
});

test("keeps missing or partial editions visible, breaks on either side and across a gap", () => {
  const a = report(1),
    missing = report(2),
    b = report(3),
    partial = report(4),
    far = report(7);
  capacity(missing).value = null;
  capacity(missing).quality = "missing";
  capacity(partial).quality = "lower_bound";
  const series = projectWithKnownContexts([a, missing, b, partial, far])
    .series[0]!.latest;
  expect(series.map((p) => p.reportId)).toEqual(
    [a, missing, b, partial, far].map((r) => r.reportId),
  );
  expect(series.map((p) => p.connectFrom)).toEqual([
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(series[1]!.breakReasons).toContain("missing");
  expect(series[2]!.breakReasons).toContain("missing");
  expect(series[3]!.breakReasons).toContain("quality");
  expect(series[4]!.breakReasons).toContain("gap");
});

test("labels changed method, price, unit, window, model mix and account count", () => {
  const a = report(1),
    b = report(2);
  b.methodVersion = "metrics-2";
  b.periods.capacity.from = "2026-09-01T00:00:00.000Z";
  Object.assign(capacity(b), {
    unit: "seconds",
    price: { ...capacity(b).price, monthlyUsd: 120 },
    rateCardVersion: "rates-b",
    counts: { ...capacity(b).counts, accounts: 2 },
    modelMix: [{ model: "model-b", share: 1 }],
  });
  const point = projectWithKnownContexts([a, b]).series[0]!.latest[1]!;
  expect(point.connectFrom).toBeNull();
  expect(point.breakReasons).toEqual([
    "method",
    "unit",
    "window",
    "price",
    "rate_card",
    "model_mix",
    "accounts",
  ]);
});

test("latest correction uses its own cohort and unknown evidence never links", () => {
  const a = report(1),
    b = report(2),
    correction = report(2, 2);
  correction.metrics[1]!.cohort.model = "model-b";
  correction.metrics[1]!.cohort.effort = null;
  const speed = projectWithKnownContexts([a, b, correction]).series[1]!;
  expect(speed.original[1]!.connectFrom).toBe(a.reportId);
  expect(speed.latest[1]).toEqual({
    reportId: correction.reportId,
    connectFrom: null,
    breakReasons: ["cohort", "unknown"],
  });
});
