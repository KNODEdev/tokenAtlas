import { expect, test } from "bun:test";
import type { MetricReport, MetricResult } from "../../shared/metric-report";
import { latestMetricCorrection, metricChange, metricReason, metricValue } from "./metric-reports";
import { setLanguage } from "./i18n";

const en = (english: string) => english;
const result = (overrides: Partial<MetricResult> = {}): MetricResult => ({ metric: "throughput", unit: "tok/s",
  cohort: { provider: "codex", model: "fixture", mode: "standard", effort: null, plan: null, funding: "subscription", timing: "client" },
  basis: "measured", value: 40, previous: 20, change: 100, p90: null, counts: { current: 30, previous: 30, accounts: 1 },
  coverage: { current: 1, previous: 1 }, quality: "ready", preparation: "ready", comparable: true, reasons: [], priceBasis: null,
  rateCardVersion: null, ...overrides });

test("metric readouts preserve a real zero, missing values, units and lower bounds", () => {
  setLanguage("en");
  expect(metricValue(result({ value: 0, metric: "ttft", unit: "seconds" }), en)).toBe("0.0 s");
  expect(metricValue(result({ value: null, quality: "missing" }), en)).toBe("No measurement");
  expect(metricValue(result({ quality: "lower_bound" }), en)).toBe("≥ 40.0 tok/s");
  expect(metricValue(result({ quality: "partial" }), en)).toBe("40.0 tok/s");
  expect(metricValue(result({ metric: "capacity", unit: "api_usd_per_plan_usd", value: 4 }), en)).toBe("≈ 4.00×");
});

test("changes use the prepared percentage only with a valid comparable basis", () => {
  setLanguage("en");
  expect(metricChange(result({ change: 17 }), en)).toBe("+17.0%");
  for (const patch of [{ comparable: false }, { previous: 0 }, { quality: "lower_bound" as const }, { change: null }, { quality: "preliminary" as const }])
    expect(metricChange(result(patch), en)).toBe("Not comparable");
});

test("metric numbers follow the existing English and Polish locale and reason labels stay readable", () => {
  const pl = (_english: string, polish: string) => polish;
  try {
    setLanguage("pl");
    expect(metricValue(result({ value: 0.8, metric: "ttft", unit: "seconds" }), pl)).toBe("0,8 s");
    expect(metricValue(result({ value: 100 }), pl)).toBe("100,0 tok/s");
    expect(metricValue(result({ value: 0.36, metric: "capacity", unit: "api_usd_per_plan_usd" }), pl)).toBe("≈ 0,36×");
    expect(metricChange(result({ change: 25 }), pl)).toBe("+25,0%");
    expect(metricReason("late_observations", pl)).toBe("Spóźnione obserwacje");
    expect(metricReason("unrecognized_reason", pl)).toBe("Dodatkowe ograniczenie danych");
    setLanguage("en");
    expect(metricValue(result({ value: 0.8, metric: "ttft", unit: "seconds" }), en)).toBe("0.8 s");
    expect(metricValue(result({ value: 100 }), en)).toBe("100.0 tok/s");
    expect(metricChange(result({ change: 25 }), en)).toBe("+25.0%");
    expect(metricReason("small_sample", en)).toBe("Small sample");
  } finally { setLanguage("en"); }
});

test("a correction stays in its original dataset and observation period", () => {
  const period = { from: "2026-10-01", until: "2026-10-31" };
  const original = { datasetId: "fixture", reportId: "a", reportAsOf: period.until, revision: 1,
    periods: { capacity: period, speed: period } } as MetricReport;
  const corrected = { ...original, reportId: "b", revision: 2 };
  expect(latestMetricCorrection(original, [{ ...corrected, datasetId: "other", revision: 9 },
    { ...corrected, reportAsOf: "2026-11-01", revision: 10 }, corrected])).toBe(corrected);
  expect(original.reportId).toBe("a");
});
