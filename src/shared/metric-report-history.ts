import type {
  MetricHistory,
  MetricHistoryBreak,
  MetricHistoryPoint,
  MetricName,
  MetricReport,
  MetricResult,
} from "./metric-report";

const DAY_MS = 86_400_000;
const METRICS = ["capacity", "throughput", "ttft"] as const;
const PERIODS = [
  "capacity",
  "previousCapacity",
  "speed",
  "previousSpeed",
] as const;

function periodKey(report: MetricReport): string {
  return JSON.stringify([
    report.datasetId,
    report.reportAsOf,
    ...PERIODS.map((name) => {
      const { from, until } = report.periods[name];
      return [from, until];
    }),
  ]);
}

function compareEdition(a: MetricReport, b: MetricReport): number {
  return a.revision - b.revision || a.reportId.localeCompare(b.reportId);
}

export type MetricHistoryContexts = Partial<Record<MetricName, string>>;

interface Observation {
  report: MetricReport;
  result: MetricResult;
  at: number;
  context?: string;
}

// Rolling windows advance with the observation date. Compare their offsets, not the dates themselves.
function measurementWindow({ report, result, at }: Observation): number[] {
  const periods =
    result.metric === "capacity"
      ? [report.periods.capacity, report.periods.previousCapacity]
      : [report.periods.speed, report.periods.previousSpeed];
  return periods.flatMap(({ from, until }) => [
    Date.parse(from) - at,
    Date.parse(until) - at,
  ]);
}

function known(value: string | null | undefined): boolean {
  return (
    !!value?.trim() &&
    !/^(?:unknown\b|mixed\b|mixed_or_unknown\b|unavailable\b|\?$)/i.test(
      value.trim(),
    )
  );
}

function knownConditions({ result }: Observation): boolean {
  const { provider, model, mode, effort, plan, funding, timing } =
    result.cohort;
  if (
    ![provider, mode, plan, funding, timing, result.rateCardVersion].every(
      known,
    )
  )
    return false;
  if (result.reasons.includes("cohort_or_terms_changed")) return false;
  if (result.metric !== "capacity") return known(model) && known(effort);
  // Capacity describes the allowance as a whole. Model and effort do not identify this cohort.
  return (
    known(result.priceBasis) &&
    !!result.price?.effectiveFrom &&
    Number.isFinite(Date.parse(result.price.effectiveFrom)) &&
    !!result.modelMix?.length &&
    result.modelMix.every(({ model }) => known(model))
  );
}

function cohortKey({ cohort, basis }: MetricResult): string {
  const { provider, model, mode, effort, plan, funding, timing } = cohort;
  return JSON.stringify([
    provider,
    model,
    mode,
    effort,
    plan,
    funding,
    timing,
    basis,
  ]);
}

function priceKey(result: MetricResult): string {
  const { price } = result;
  return JSON.stringify([
    result.priceBasis,
    price?.monthlyUsd,
    price?.currency,
    price?.effectiveFrom,
    price?.kind,
  ]);
}

function mixKey(result: MetricResult): string {
  return JSON.stringify(
    result.modelMix
      ?.map(({ model, share }) => JSON.stringify([model, share]))
      .sort() ?? null,
  );
}

function breakReasons(
  previous: Observation,
  current: Observation,
): MetricHistoryBreak[] {
  const reasons: MetricHistoryBreak[] = [];
  const a = previous.result,
    b = current.result;
  const elapsed = current.at - previous.at;
  if (elapsed > DAY_MS) reasons.push("gap");
  if (
    a.value === null ||
    b.value === null ||
    !Number.isFinite(a.value) ||
    !Number.isFinite(b.value)
  )
    reasons.push("missing");
  if (
    a.quality !== "ready" ||
    b.quality !== "ready" ||
    a.preparation !== "ready" ||
    b.preparation !== "ready"
  )
    reasons.push("quality");
  if (previous.report.datasetId !== current.report.datasetId)
    reasons.push("dataset");
  if (previous.report.methodVersion !== current.report.methodVersion)
    reasons.push("method");
  if (a.unit !== b.unit) reasons.push("unit");
  if (
    cohortKey(a) !== cohortKey(b) ||
    (previous.context &&
      current.context &&
      previous.context !== current.context)
  )
    reasons.push("cohort");
  const before = measurementWindow(previous),
    after = measurementWindow(current);
  if (elapsed === 0 || before.some((offset, index) => offset !== after[index]))
    reasons.push("window");
  if (priceKey(a) !== priceKey(b)) reasons.push("price");
  if (a.rateCardVersion !== b.rateCardVersion) reasons.push("rate_card");
  if (mixKey(a) !== mixKey(b)) reasons.push("model_mix");
  if (a.counts.accounts !== b.counts.accounts) reasons.push("accounts");
  if (
    !Number.isFinite(elapsed) ||
    !previous.context ||
    !current.context ||
    !knownConditions(previous) ||
    !knownConditions(current)
  )
    reasons.push("unknown");
  return reasons;
}

function points(
  reports: readonly MetricReport[],
  metric: MetricName,
  contexts?: ReadonlyMap<string, MetricHistoryContexts>,
): MetricHistoryPoint[] {
  const series: MetricHistoryPoint[] = [];
  let previous: Observation | undefined;
  for (const report of reports) {
    const result = report.metrics.find((entry) => entry.metric === metric);
    if (!result) continue;
    const current = {
      report,
      result,
      at: Date.parse(report.reportAsOf),
      context: contexts?.get(report.reportId)?.[metric],
    };
    const breaks = previous ? breakReasons(previous, current) : [];
    series.push({
      reportId: report.reportId,
      connectFrom: previous && !breaks.length ? previous.report.reportId : null,
      breakReasons: breaks,
    });
    previous = current;
  }
  return series;
}

/** Projects links and edition IDs from immutable reports. Values stay in their source report. */
export function buildMetricHistory(
  reports: readonly MetricReport[],
  contexts?: ReadonlyMap<string, MetricHistoryContexts>,
): MetricHistory {
  const editions = new Map<
    string,
    { original: MetricReport; latest: MetricReport }
  >();
  for (const report of reports) {
    const key = periodKey(report);
    const entry = editions.get(key);
    if (!entry) {
      editions.set(key, { original: report, latest: report });
      continue;
    }
    if (compareEdition(report, entry.original) < 0) entry.original = report;
    if (compareEdition(report, entry.latest) > 0) entry.latest = report;
  }
  const ordered = [...editions]
    .sort(
      ([keyA, a], [keyB, b]) =>
        Date.parse(a.original.reportAsOf) - Date.parse(b.original.reportAsOf) ||
        keyA.localeCompare(keyB),
    )
    .map(([, entry]) => entry);
  const original = ordered.map((entry) => entry.original);
  const latest = ordered.map((entry) => entry.latest);
  return {
    version: 1,
    series: METRICS.map((metric) => ({
      metric,
      original: points(original, metric, contexts),
      latest: points(latest, metric, contexts),
    })),
  };
}
