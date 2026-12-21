import { firstTokenSummary, type FirstTokenSamples } from "./first-token";
import {
  METRIC_REPORT_METHOD,
  metricPeriods,
  type MetricCohort,
  type MetricName,
  type MetricReport,
  type MetricResult,
} from "./metric-report";
export interface CapacityReportWindow {
  id: string;
  start: string;
  end: string;
  plan: string | null;
  price: number | null;
  priceVersion: string | null;
  priceFrom?: string | null;
  priceSource?: string | null;
  modelMix?: Array<{ model: string; tokens: number }>;
  apiUsd: number | null;
  observedPp: number;
  lowerBound: boolean;
  reasons: string[];
  context: string;
}
export interface SpeedReportPeriod {
  calls: number;
  timedCalls: number;
  longCalls: number;
  longOut: number;
  longMs: number;
  firstToken: FirstTokenSamples;
  ttftContext?: string;
  context: string;
}
export interface MetricReportEvidence {
  version: 1;
  methodVersion: string;
  asOf: string;
  cohort: MetricCohort;
  capacity: CapacityReportWindow[];
  speed: { current: SpeedReportPeriod; previous: SpeedReportPeriod };
  preparation: { capacity: boolean; speed: boolean; ttft: boolean };
  sourceWatermarks: MetricReport["sourceWatermarks"];
  rateCardVersion: string;
}
const median = (a: number[]) => {
  const s = a.toSorted((a, b) => a - b),
    m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : null;
};
export function evaluateMetricEvidence(
  e: MetricReportEvidence,
): MetricResult[] {
  return evaluateMetricEvidenceWithContexts(e).metrics;
}

export function evaluateMetricEvidenceWithContexts(e: MetricReportEvidence): {
  metrics: MetricResult[];
  contexts: Record<MetricName, string | null>;
} {
  if (e.methodVersion !== METRIC_REPORT_METHOD || e.version !== 1)
    throw new Error("Unsupported frozen method");
  const periods = metricPeriods(e.asOf);
  const base = (
    metric: MetricResult["metric"],
    unit: MetricResult["unit"],
  ): MetricResult => ({
    metric,
    unit,
    cohort: e.cohort,
    basis:
      metric === "capacity"
        ? "weekly median × 30.4375 / 7 / dated monthly USD price"
        : metric === "throughput"
          ? "long output tokens / measured seconds"
          : "exact merged client-reported turn histogram",
    value: null,
    previous: null,
    change: null,
    p90: null,
    counts: { current: 0, previous: 0, accounts: 1 },
    coverage: { current: null, previous: null },
    quality: "missing",
    preparation: "ready",
    comparable: false,
    reasons: [],
    priceBasis: null,
    rateCardVersion: e.rateCardVersion,
  });
  const cap = (from: string, until: string) => {
    const candidates = [
      ...new Map(
        e.capacity
          .filter((w) => w.end > from && w.end <= until && w.start >= from)
          .map((w) => [
            w.id,
            {
              ...w,
              reasons: [
                ...new Set([
                  ...w.reasons,
                  ...(!w.priceFrom || !Number.isFinite(Date.parse(w.priceFrom))
                    ? ["missing_dated_price_basis"]
                    : []),
                ]),
              ],
            },
          ]),
      ).values(),
    ];
    const valid = candidates.filter(
      (w) =>
        !w.reasons.length &&
        w.observedPp >= 10 &&
        w.price !== null &&
        w.price > 0 &&
        w.apiUsd !== null,
    );
    const priceCandidate = valid[0] ?? candidates.find((w) => w.price !== null);
    const contexts = new Set(valid.map((w) => w.context));
    const values = valid.map(
      (w) => ((w.apiUsd! / w.observedPp) * 100 * (30.4375 / 7)) / w.price!,
    );
    const mix = new Map<string, number>();
    for (const w of valid)
      for (const m of w.modelMix ?? [])
        mix.set(m.model, (mix.get(m.model) ?? 0) + m.tokens);
    const total = [...mix.values()].reduce((a, b) => a + b, 0),
      modelMix = [...mix]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([model, tokens]) => ({
          model,
          share: total ? tokens / total : 0,
        }));
    const exclusions: Record<string, number> = {};
    for (const w of candidates)
      for (const reason of w.reasons)
        exclusions[reason] = (exclusions[reason] ?? 0) + 1;
    return {
      modelMix,
      plan:
        new Set(valid.map((w) => w.plan)).size === 1
          ? (valid[0]?.plan ?? null)
          : null,
      exclusions,
      priceInfo:
        priceCandidate?.price != null
          ? {
              monthlyUsd: priceCandidate.price,
              currency: "USD" as const,
              effectiveFrom: priceCandidate.priceFrom ?? null,
              source: priceCandidate.priceSource ?? null,
              kind: "catalog" as const,
            }
          : null,
      value: contexts.size === 1 ? median(values) : null,
      n: valid.length,
      coverage: candidates.length ? valid.length / candidates.length : null,
      lower: valid.some((w) => w.lowerBound),
      contexts: [...contexts].sort().join("|"),
      singleContext:
        contexts.size === 1 ? (contexts.values().next().value ?? null) : null,
      price: priceCandidate?.priceVersion ?? null,
      reasons: [...new Set(candidates.flatMap((w) => w.reasons))].concat(
        contexts.size > 1 ? ["mixed_price_plan_promotion_or_model_mix"] : [],
      ),
    };
  };
  const a = cap(periods.capacity.from, periods.capacity.until),
    b = cap(periods.previousCapacity.from, periods.previousCapacity.until);
  const capacity = base("capacity", "api_usd_per_plan_usd");
  Object.assign(capacity, {
    cohort: {
      ...e.cohort,
      model: null,
      mode: "aggregate",
      effort: null,
      plan: a.plan,
    },
    value: a.value,
    previous: b.value,
    counts: { current: a.n, previous: b.n, accounts: 1 },
    coverage: { current: a.coverage, previous: b.coverage },
    quality:
      a.value === null
        ? "missing"
        : a.lower
          ? "lower_bound"
          : a.n < 3
            ? "preliminary"
            : a.coverage !== 1
              ? "partial"
              : "ready",
    priceBasis: a.price,
    price: a.priceInfo,
    exclusions: a.exclusions,
    modelMix: a.modelMix,
    reasons: a.reasons,
    preparation: e.preparation.capacity ? "preparing" : "ready",
  });
  const speed = base("throughput", "tok/s"),
    ttft = base("ttft", "seconds");
  const now = e.speed.current,
    prev = e.speed.previous;
  speed.value = now.longMs > 0 ? (now.longOut * 1000) / now.longMs : null;
  speed.previous = prev.longMs > 0 ? (prev.longOut * 1000) / prev.longMs : null;
  speed.counts = {
    current: now.longCalls,
    previous: prev.longCalls,
    accounts: 1,
  };
  speed.coverage = {
    current: now.calls ? now.timedCalls / now.calls : null,
    previous: prev.calls ? prev.timedCalls / prev.calls : null,
  };
  const n = firstTokenSummary(now.firstToken),
    p = firstTokenSummary(prev.firstToken);
  ttft.value = n.median_ms === null ? null : n.median_ms / 1000;
  ttft.previous = p.median_ms === null ? null : p.median_ms / 1000;
  ttft.p90 = n.p90_ms === null ? null : n.p90_ms / 1000;
  ttft.counts = { current: n.measured, previous: p.measured, accounts: 1 };
  ttft.coverage = { current: n.coverage, previous: p.coverage };
  for (const metric of [speed, ttft]) {
    metric.preparation = e.preparation[
      metric.metric === "ttft" ? "ttft" : "speed"
    ]
      ? "preparing"
      : "ready";
    metric.quality =
      metric.value === null
        ? "missing"
        : metric.counts.current < 30
          ? "preliminary"
          : (metric.coverage.current ?? 0) < 0.8
            ? "partial"
            : "ready";
    metric.comparable =
      metric.quality === "ready" &&
      metric.preparation === "ready" &&
      metric.counts.previous >= 30 &&
      (metric.coverage.previous ?? 0) >= 0.8 &&
      (metric.metric === "ttft"
        ? (now.ttftContext ?? now.context) ===
          (prev.ttftContext ?? prev.context)
        : now.context === prev.context);
    if (
      metric.metric === "ttft"
        ? (now.ttftContext ?? now.context) !==
          (prev.ttftContext ?? prev.context)
        : now.context !== prev.context
    )
      metric.reasons.push("cohort_or_terms_changed");
  }
  capacity.comparable =
    capacity.quality === "ready" &&
    capacity.preparation === "ready" &&
    b.n >= 3 &&
    !b.lower &&
    a.contexts === b.contexts &&
    JSON.stringify(a.modelMix) === JSON.stringify(b.modelMix) &&
    b.coverage === 1;
  if (JSON.stringify(a.modelMix) !== JSON.stringify(b.modelMix))
    capacity.reasons.push("model_mix_changed");
  for (const metric of [capacity, speed, ttft]) {
    if (metric.value === null) metric.reasons.push("no_qualified_measurement");
    if (metric.counts.current < (metric.metric === "capacity" ? 3 : 30))
      metric.reasons.push("small_sample");
    if (!metric.comparable) metric.reasons.push("comparison_unavailable");
    if (
      metric.comparable &&
      metric.previous !== null &&
      metric.previous > 0 &&
      metric.value !== null
    )
      metric.change = (metric.value / metric.previous - 1) * 100;
    else metric.comparable = false;
  }
  return {
    metrics: [capacity, speed, ttft],
    contexts: {
      capacity: a.singleContext,
      throughput: now.context,
      ttft: now.ttftContext ?? null,
    },
  };
}

export function selectMetricSpeedCohort<
  T extends {
    model: string | null;
    speed?: string;
    effort?: string | null;
    total: { calls: number; long_calls: number };
  },
>(models: readonly T[]): T | undefined {
  const measurable = models.filter((m) => m.total.long_calls > 0),
    calls = new Map<string | null, number>();
  for (const model of models)
    calls.set(model.model, (calls.get(model.model) ?? 0) + model.total.calls);
  const model = measurable.toSorted(
    (a, b) =>
      (calls.get(b.model) ?? 0) - (calls.get(a.model) ?? 0) ||
      String(a.model).localeCompare(String(b.model)),
  )[0]?.model;
  return measurable
    .filter((m) => m.model === model)
    .toSorted(
      (a, b) =>
        b.total.calls - a.total.calls ||
        Number(b.speed === "standard") - Number(a.speed === "standard") ||
        String(a.speed).localeCompare(String(b.speed)) ||
        String(a.effort).localeCompare(String(b.effort)),
    )[0];
}
