import { useId, useState } from "react";
import type { MetricHistory, MetricHistoryBreak, MetricHistoryView, MetricName, MetricReport } from "../../shared/metric-report";
import { calendarTimeTicks } from "../lib/chart-dates";
import { countLabel } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { metricLabel, metricQuality, metricValue, type MetricTranslate } from "../lib/metric-reports";
import { EmptyState, HelpDot, Tabs } from "./ui";
import "./MetricHistoryChart.css";

const DAY = 86_400_000;
const WIDTH = 760, HEIGHT = 202, LEFT = 64, RIGHT = 724, TOP = 16, BOTTOM = 168;
type HistoryRange = "30" | "90" | "all";

function breakLabel(reason: MetricHistoryBreak, t: MetricTranslate): string {
  const labels: Record<MetricHistoryBreak, [string, string]> = {
    gap: ["Gap between observation ends", "Przerwa między końcami obserwacji"],
    missing: ["Missing measurement", "Brak pomiaru"],
    quality: ["Different data quality", "Ograniczona jakość danych"],
    dataset: ["Different dataset", "Inny zbiór danych"],
    method: ["Method changed", "Zmiana metody"],
    unit: ["Unit changed", "Zmiana jednostki"],
    cohort: ["Cohort changed", "Zmiana kohorty"],
    window: ["Measurement window changed", "Zmiana okna pomiaru"],
    price: ["Price changed", "Zmiana ceny"],
    rate_card: ["Rate card changed", "Zmiana cennika"],
    model_mix: ["Model mix changed", "Zmiana udziałów modeli"],
    accounts: ["Account count changed", "Zmiana liczby kont"],
    unknown: ["Measurement conditions unconfirmed", "Niepotwierdzone warunki pomiaru"],
  };
  return t(...(labels[reason] ?? labels.unknown));
}

export function MetricHistoryChart({ history, metric, reports, selected, published, onPick }: {
  history: MetricHistory; metric: MetricName; reports: readonly MetricReport[];
  selected: string | undefined; published: ReadonlySet<string>; onPick: (reportId: string) => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [range, setRange] = useState<HistoryRange>("30");
  const [view, setView] = useState<MetricHistoryView>("original");
  const [activePoint, setActivePoint] = useState<string | null>(null);
  const byId = new Map(reports.map(report => [report.reportId, report]));
  const newest = reports.reduce((max, report) => {
    const time = Date.parse(report.reportAsOf);
    return Number.isFinite(time) ? Math.max(max, time) : max;
  }, -Infinity);
  const cutoff = range === "all" ? -Infinity : newest - (Number(range) - 1) * DAY;
  const series = history.series.find(item => item.metric === metric)?.[view] ?? [];
  const points = series.flatMap(point => {
    const report = byId.get(point.reportId);
    if (!report) return [];
    const time = Date.parse(report.reportAsOf);
    if (!Number.isFinite(time) || time < cutoff) return [];
    const result = report.metrics.find(item => item.metric === metric);
    return [{ ...point, report, time, result, value: result?.value ?? null }];
  });
  const values = points.filter((point): point is typeof point & { value: number } => point.value != null && Number.isFinite(point.value));
  const visible = new Map(values.map(point => [point.reportId, point]));
  const from = points[0]?.time ?? newest, until = points.at(-1)?.time ?? newest;
  const max = values.reduce((high, point) => Math.max(high, point.value), 0) || 1;
  const x = (time: number) => from === until ? (LEFT + RIGHT) / 2 : LEFT + (RIGHT - LEFT) * (time - from) / (until - from);
  const y = (value: number) => BOTTOM - (BOTTOM - TOP) * value / max;
  const ticks = calendarTimeTicks(from, until, (RIGHT - LEFT) / 2, locale);
  const unit = metric === "capacity" ? t("API-eq per $1", "API-eq za 1 USD") : metric === "throughput" ? "tok/s" : "s";
  const axisValue = new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 });
  const baseline = values.length ? BOTTOM : 8;
  const tabPoint = points.find(point => point.reportId === activePoint) ?? points.find(point => point.reportId === selected) ?? points[0];

  return <div className="metric-history-chart">
    <div className="metric-history-controls">
      <div role="group" aria-label={t("Observation range", "Zakres obserwacji")}><Tabs value={range} onChange={setRange} options={[
        { value: "30", label: t("30 days", "30 dni") }, { value: "90", label: t("90 days", "90 dni") },
        { value: "all", label: t("All history", "Cała historia") },
      ]} /></div>
      <div role="group" aria-label={t("Edition series", "Seria wydań")}><Tabs value={view} onChange={setView} options={[
        { value: "original", label: t("Original records", "Pierwotne zapisy") },
        { value: "latest", label: t("Latest corrections", "Najnowsze korekty") },
      ]} /></div>
    </div>
    <p id={id} className="metric-history-caption">{unit} · {t("Observation end (UTC)", "Koniec obserwacji (UTC)")}
      {points.length > 0 && ` · ${points[0]!.report.reportAsOf.slice(0, 10)} → ${points.at(-1)!.report.reportAsOf.slice(0, 10)} · ${countLabel(points.length, ["report", "reports"], ["raport", "raporty", "raportów"])}`}{" "}
      <HelpDot label={t("How to read the timeline", "Jak czytać oś czasu")}>
      {t("The range counts back from the newest saved observation. Select a point to open its exact edition. Use the arrow keys to move between points. Hollow circles indicate limited data quality. A cross below the axis means a missing value. Lines connect comparable observations only.", "Zakres liczymy od końca najnowszej zapisanej obserwacji. Wybierz punkt, aby otworzyć jego wydanie. Użyj strzałek, aby przechodzić między punktami. Puste kółka oznaczają ograniczoną jakość danych. Krzyżyk pod osią oznacza brak wyniku. Linie łączą tylko porównywalne obserwacje.")}
    </HelpDot></p>
    {values.length === 0 && <EmptyState title={t("No numeric observations in this range", "Brak wyników liczbowych w tym zakresie")} />}
    {points.length > 0 && <svg viewBox={`0 0 ${WIDTH} ${values.length ? HEIGHT : 44}`} role="group" aria-label={metricLabel(metric, t)} aria-describedby={id}>
        {values.length > 0 && [0, 1 / 3, 2 / 3, 1].map(fraction => <g key={fraction} aria-hidden="true">
          <line x1={LEFT} x2={RIGHT} y1={y(max * fraction)} y2={y(max * fraction)} stroke="var(--line)" strokeDasharray={fraction ? "3 4" : undefined} />
          <text x={LEFT - 8} y={y(max * fraction) + 4} textAnchor="end">{axisValue.format(max * fraction)}</text>
        </g>)}
        {ticks.map(tick => <text key={tick.time} aria-hidden="true" x={x(tick.time)} y={baseline + 27} textAnchor="middle">{tick.label}</text>)}
        {values.map(point => {
          const previous = point.connectFrom ? visible.get(point.connectFrom) : undefined;
          return previous && <line key={point.reportId} aria-hidden="true" data-connect-to={point.reportId}
            x1={x(previous.time)} y1={y(previous.value)} x2={x(point.time)} y2={y(point.value)} stroke="var(--text)" strokeWidth={1.5} />;
        })}
        {points.map((point, index) => {
          const name = [`${point.report.reportAsOf.slice(0, 10)} UTC`, metricValue(point.result, t), metricQuality(point.result, t),
            `${t("Revision", "Rewizja")} ${point.report.revision}`, published.has(point.reportId) ? t("Published", "Opublikowane") : t("Saved locally", "Zapisane lokalnie"),
            ...point.breakReasons.map(reason => breakLabel(reason, t))].join(" · ");
          const cx = x(point.time), numeric = visible.get(point.reportId), cy = numeric ? y(numeric.value) : baseline + 11;
          return <g key={point.reportId} id={`${id}-point-${index}`} className="metric-history-point" role="button"
            tabIndex={point.reportId === tabPoint?.reportId ? 0 : -1} aria-label={name} aria-pressed={point.reportId === selected}
            data-report-id={point.reportId} onFocus={() => setActivePoint(point.reportId)} onClick={() => onPick(point.reportId)} onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onPick(point.reportId);
                return;
              }
              const target = event.key === "ArrowLeft" ? index - 1 : event.key === "ArrowRight" ? index + 1
                : event.key === "Home" ? 0 : event.key === "End" ? points.length - 1 : -1;
              if (target < 0 || target >= points.length) return;
              event.preventDefault();
              document.getElementById(`${id}-point-${target}`)?.focus();
            }}>
            <title>{name}</title>
            <circle cx={cx} cy={cy} r={9} fill="transparent" />
            {numeric ? <circle cx={cx} cy={cy} r={4} fill={point.result?.quality === "ready" ? "var(--accent)" : "var(--surface)"} stroke="var(--accent)" strokeWidth={1.5} />
              : <path d={`M ${cx - 3} ${cy - 3} l 6 6 m -6 0 l 6 -6`} stroke="var(--muted)" />}
            <circle className="metric-history-ring" cx={cx} cy={cy} r={7} fill="none" stroke="var(--text)" />
          </g>;
        })}
      </svg>}
  </div>;
}
