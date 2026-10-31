import type { MetricName, MetricPeriod, MetricReport, MetricResult } from "../../shared/metric-report";
import { getLocale } from "./i18n";
import { signedPct } from "./format";

export type MetricTranslate = (en: string, pl: string) => string;

export function metricLabel(metric: MetricName, t: MetricTranslate): string {
  return metric === "capacity" ? t("Capacity for price", "Pojemność za cenę")
    : metric === "throughput" ? t("Response throughput", "Tempo odpowiedzi") : t("First token", "Pierwszy token");
}

export function metricValue(metric: MetricResult | undefined, t: MetricTranslate): string {
  if (metric?.value == null || !Number.isFinite(metric.value)) return t("No measurement", "Brak pomiaru");
  const prefix = metric.quality === "lower_bound" ? "≥ " : metric.metric === "capacity" ? "≈ " : "";
  const digits = metric.metric === "capacity" ? 2 : 1;
  const value = metric.value.toLocaleString(getLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${prefix}${value}${metric.unit === "tok/s" ? " tok/s" : metric.unit === "seconds" ? " s" : "×"}`;
}

export function metricChange(metric: MetricResult | undefined, t: MetricTranslate): string {
  if (!metric || !metric.comparable || metric.quality !== "ready" || metric.change == null || !Number.isFinite(metric.change)
    || metric.previous == null || metric.previous <= 0) return t("Not comparable", "Brak porównania");
  return signedPct(metric.change, 1);
}

export function metricReason(reason: string, t: MetricTranslate): string {
  const labels: Record<string, [string, string]> = {
    no_qualified_measurement: ["No qualifying measurement", "Brak kwalifikowanego pomiaru"],
    small_sample: ["Small sample", "Mała próba"],
    comparison_unavailable: ["Comparison unavailable", "Brak porównania"],
    cohort_or_terms_changed: ["Cohort or terms changed", "Zmiana kohorty lub warunków"],
    model_mix_changed: ["Model mix changed", "Zmiana udziałów modeli"],
    mixed_price_plan_promotion_or_model_mix: ["Mixed prices, plans or measurement conditions", "Różne ceny, plany lub warunki pomiaru"],
    plan_change: ["Plan changed", "Zmiana planu"],
    open_window: ["Window still open", "Okno jeszcze trwa"],
    unknown_promotion_terms: ["Promotion terms unknown", "Nieznane warunki promocji"],
    promotional_window: ["Promotional window", "Okno promocyjne"],
    price_change_inside_window: ["Price changed within the window", "Zmiana ceny w trakcie okna"],
    missing_or_zero_price: ["Missing or zero plan price", "Brak ceny planu lub cena zerowa"],
    late_observations: ["Late observations", "Spóźnione obserwacje"],
    late_data: ["Late observations", "Spóźnione obserwacje"],
    source_correction: ["Source data corrected", "Korekta danych źródłowych"],
    price_correction: ["Price corrected", "Korekta ceny"],
    method_change: ["Method changed", "Zmiana metody"],
    "Late observations": ["Late observations", "Spóźnione obserwacje"],
  };
  const label = labels[reason];
  return label ? t(...label) : t("Additional data limitation", "Dodatkowe ograniczenie danych");
}

export function metricQuality(metric: MetricResult | undefined, t: MetricTranslate): string {
  if (!metric) return t("No measurement", "Brak pomiaru");
  return ({ ready: t("Measured", "Pomiar"), missing: t("No measurement", "Brak pomiaru"),
    preliminary: t("Preliminary", "Wstępne"), partial: t("Partial data", "Częściowe dane"),
    lower_bound: t("Lower bound", "Dolna granica") })[metric.quality];
}

export function metricCohort(metric: MetricResult | undefined, t: MetricTranslate): string {
  if (!metric) return t("No cohort", "Brak kohorty");
  const c = metric.cohort;
  return [c.provider, c.model, c.mode, c.effort ?? t("unknown effort", "nieznany effort"), c.plan, c.funding].filter(Boolean).join(" · ");
}

export function metricPeriod(period: MetricPeriod): string {
  return `${period.from.slice(0, 10)} → ${period.until.slice(0, 10)} UTC`;
}

export function sameMetricPeriod(left: MetricReport, right: MetricReport): boolean {
  return left.datasetId === right.datasetId && left.reportAsOf === right.reportAsOf
    && left.periods.capacity.from === right.periods.capacity.from && left.periods.capacity.until === right.periods.capacity.until
    && left.periods.speed.from === right.periods.speed.from && left.periods.speed.until === right.periods.speed.until;
}

export function latestMetricCorrection(report: MetricReport, reports: readonly MetricReport[]): MetricReport {
  return reports.filter(candidate => sameMetricPeriod(report, candidate))
    .reduce((latest, candidate) => candidate.revision > latest.revision ? candidate : latest, report);
}
