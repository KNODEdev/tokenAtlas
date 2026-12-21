export const METRIC_REPORT_SCHEMA = 1 as const;
export const METRIC_REPORT_METHOD = "metrics-1" as const;
export type MetricName = "capacity" | "throughput" | "ttft";
export interface MetricPeriod {
  from: string;
  until: string;
}
export interface MetricCohort {
  provider: string;
  model: string | null;
  mode: string;
  effort: string | null;
  plan: string | null;
  funding: string;
  timing: string;
}
export interface MetricResult {
  metric: MetricName;
  unit: "api_usd_per_plan_usd" | "tok/s" | "seconds";
  cohort: MetricCohort;
  basis: string;
  value: number | null;
  previous: number | null;
  change: number | null;
  p90: number | null;
  counts: { current: number; previous: number; accounts: number };
  coverage: { current: number | null; previous: number | null };
  quality: "missing" | "partial" | "lower_bound" | "preliminary" | "ready";
  preparation: "ready" | "preparing";
  comparable: boolean;
  reasons: string[];
  priceBasis: string | null;
  rateCardVersion: string | null;
  price?: {
    monthlyUsd: number;
    currency: "USD";
    effectiveFrom: string | null;
    source: string | null;
    kind: "catalog";
  } | null;
  exclusions?: Record<string, number>;
  modelMix?: Array<{ model: string; share: number }>;
}
export interface MetricReport {
  schemaVersion: 1;
  methodVersion: string;
  datasetId: string;
  reportId: string;
  revision: number;
  supersedes: string | null;
  correctionReason: string | null;
  changedMetrics: MetricName[];
  reportAsOf: string;
  generatedAt: string;
  reconstruction: boolean;
  periods: {
    capacity: MetricPeriod;
    previousCapacity: MetricPeriod;
    speed: MetricPeriod;
    previousSpeed: MetricPeriod;
  };
  sourceRevision: string;
  sourceWatermarks: {
    capacity: string | null;
    speed: string | null;
    ttft: string | null;
  };
  metrics: MetricResult[];
  appCommit: string;
  evidenceHash: string;
  contentHash: string;
}
export type MetricHistoryView = "original" | "latest";
export type MetricHistoryBreak =
  | "gap"
  | "missing"
  | "quality"
  | "dataset"
  | "method"
  | "unit"
  | "cohort"
  | "window"
  | "price"
  | "rate_card"
  | "model_mix"
  | "accounts"
  | "unknown";
export interface MetricHistoryPoint {
  reportId: string;
  connectFrom: string | null;
  breakReasons: MetricHistoryBreak[];
}
export interface MetricHistory {
  version: 1;
  series: Array<{
    metric: MetricName;
    original: MetricHistoryPoint[];
    latest: MetricHistoryPoint[];
  }>;
}
export interface MetricReportList {
  reports: MetricReport[];
  latest: string | null;
  publications?: MetricPublication[];
  history?: MetricHistory;
}
export interface MetricReportResponse {
  report: MetricReport | null;
  preparation: "ready" | "preparing";
}
export interface MetricPublication {
  reportId: string;
  publishedAt: string;
  siteCommit: string;
  buildHash: string;
}
export interface PublicMetricPackage extends MetricReportList {
  schemaVersion: 1;
  datasetLabel: "author measurements";
  publications: MetricPublication[];
}
export function metricPeriods(asOf: string): MetricReport["periods"] {
  const end = Date.parse(asOf);
  if (!Number.isFinite(end) || end % 86400000)
    throw new Error("Expected full UTC day boundary");
  const period = (days: number, offset = 0) => ({
    from: new Date(end - (days + offset) * 86400000).toISOString(),
    until: new Date(end - offset * 86400000).toISOString(),
  });
  return {
    capacity: period(30),
    previousCapacity: period(30, 30),
    speed: period(7),
    previousSpeed: period(7, 7),
  };
}
