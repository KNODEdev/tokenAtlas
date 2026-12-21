import type { CalendarGranularity, RepoBucketPoint } from "../../lib/api";
import { WORKDAY_HOURS, duration, workTimeLine } from "../../lib/format";
import { spacedTicks } from "../WindowBarChart";
import { useWidth } from "../WindowStatusCard";
import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hours, MASK } from "./format";
import { CaptureControls, ChartHead } from "./presentation";
import { ChartTip } from "./ChartTip";
import { bucketAxisLabels, bucketTitle, plotFrame, valueAxis } from "./chart-axis";
import { formatQty } from "../../lib/mixFormat";
import "./history-chart.css";

const FULL_TIME_HOURS: Record<CalendarGranularity, number> = {
  day: WORKDAY_HOURS,
  week: 5 * WORKDAY_HOURS,
  month: Math.round(21.7 * WORKDAY_HOURS),
};

/** The server's key for active time whose source names no computer. */
const UNKNOWN_MACHINE = "?";

/** Time bars per computer: the chart's violet, then lighter mixes with the surface, as computer shares are drawn elsewhere. */
const MACHINE_COLORS = [
  "var(--violet)",
  "color-mix(in oklab, var(--violet) 55%, var(--surface))",
  "color-mix(in oklab, var(--violet) 30%, var(--surface))",
];

export function ProjectTimeChart({
  title,
  points,
  granularity,
  idleGap,
  hideValues = false,
  fileName,
}: {
  points: RepoBucketPoint[];
  granularity: CalendarGranularity;
  idleGap: number;
  hideValues?: boolean;
  fileName: string;
  /** Shown in the card (and its PNG) beside the explanation dot. */
  title?: string;
}) {
  const { t, locale } = useI18n();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [cardRef, chartWidth] = useWidth(1000);
  // Bars show wall-clock time (parallel sessions on one computer once); the per-session sum stays as a secondary figure.
  const totalSeconds = points.reduce((a, p) => a + (p.active_seconds || 0), 0);
  const summedSeconds = points.reduce((a, p) => a + (p.session_seconds || 0), 0);
  // Computers by their time in the range, largest first (the bottom segment); one without a name goes last.
  const machineSeconds = new Map<string, number>();
  for (const p of points) {
    for (const [machine, seconds] of Object.entries(p.active_by_machine ?? {})) {
      machineSeconds.set(machine, (machineSeconds.get(machine) ?? 0) + seconds);
    }
  }
  const machines = [...machineSeconds.keys()].sort((a, b) =>
    Number(a === UNKNOWN_MACHINE) - Number(b === UNKNOWN_MACHINE) || machineSeconds.get(b)! - machineSeconds.get(a)! || a.localeCompare(b));
  const machineColor = (machine: string) =>
    machine === UNKNOWN_MACHINE ? "var(--line2)" : MACHINE_COLORS[machines.indexOf(machine) % MACHINE_COLORS.length]!;
  const machineName = (machine: string) => (machine === UNKNOWN_MACHINE ? t("unknown computer", "nieznany komputer") : machine);
  const machineParts = (p: RepoBucketPoint) =>
    machines.map((machine) => ({ machine, seconds: p.active_by_machine?.[machine] ?? 0 })).filter((part) => part.seconds > 0);
  const fullTime = FULL_TIME_HOURS[granularity];
  const H = 170;
  const frame = plotFrame(chartWidth, H, points.length);
  const { left, right, top, bottom, plotH, slot, barW } = frame;
  const axis = valueAxis(Math.max(...points.map((p) => hours(p.active_seconds || 0)), fullTime * 1.05, 0.1));
  const y = (value: number) => bottom - (plotH * value) / axis.top;
  const refY = y(fullTime);
  const dateLabels = bucketAxisLabels(points.map(point => point.bucket), granularity, locale);
  const keptDates = spacedTicks(dateLabels.map((text, index) => ({ text, center: frame.center(index) })));
  const hoveredPoint = hoverIdx != null ? points[hoverIdx] ?? null : null;
  const showTotals = !hideValues && slot >= 46;
  const granLabel =
    granularity === "day" ? t("day", "dzień") : granularity === "week" ? t("week", "tydzień") : t("month", "miesiąc");
  const hoverTitle = hoveredPoint ? bucketTitle(hoveredPoint.bucket, granularity, locale) : "";
  const tip = hoveredPoint && (
    <ChartTip
      at={frame.center(hoverIdx!) / chartWidth}
      title={hideValues ? <>{hoverTitle} <span className="ui-missing">· {t("values hidden", "liczby ukryte")}</span></> : hoverTitle}
      rows={[
        ...machineParts(hoveredPoint).map(({ machine, seconds }) => ({
          key: machine, label: machineName(machine), color: machineColor(machine), value: hideValues ? MASK : `≈ ${duration(hours(seconds))}`,
        })),
        { key: "total", total: true, label: t("Total", "Razem"), value: hideValues ? MASK : `≈ ${duration(hours(hoveredPoint.active_seconds))}` },
        { key: "workdays", muted: true, label: t("Work time", "Czas pracy"), value: hideValues ? MASK : workTimeLine(hours(hoveredPoint.active_seconds)) ?? "—" },
        { key: "sessions", muted: true, label: t("sessions summed", "suma sesji"), value: hideValues ? MASK : `≈ ${duration(hours(hoveredPoint.session_seconds))}` },
      ]}
    />
  );
  return (
    <div
      ref={cardRef}
      style={{
        background: "var(--surface)",
        padding: "var(--s-2) 0 var(--s-3)",
      }}
    >
      <ChartHead
        title={title}
        help={t(
          "Bars: wall-clock active hours per {0}, one segment per computer; the figure above a bar is its total. Sessions running at the same time on one computer (subagents, reviews) count once; \"sessions summed\" adds each session's own time. Dashed line: full work capacity ({1} h per {2}, {3}h/workday) - reference, not a target. Idle threshold {4} min.",
          `Słupki: godziny aktywne wg zegara na ${granLabel}, jeden odcinek na komputer; liczba nad słupkiem to jego suma. Sesje działające naraz na jednym komputerze (subagenty, przeglądy) liczą się raz; „suma sesji" dodaje czas każdej sesji osobno. Przerywana linia: pełny wymiar pracy (${fullTime} h na ${granLabel}, ${WORKDAY_HOURS}h/dzień rob.) — odniesienie, nie cel. Próg bezczynności ${idleGap} min.`, [granLabel, fullTime, granLabel, WORKDAY_HOURS, idleGap],
        )}
        controls={<CaptureControls targetRef={cardRef} fileName={fileName} label={t("time spent on the project", "czas spędzony na projekcie")} />}
      />
      <div className="phc-plot">
        <svg className="phc-svg" viewBox={`0 0 ${chartWidth} ${H}`} width="100%" height={H} onMouseLeave={() => setHoverIdx(null)}>
          {axis.ticks.map((value, i) => (
            <g key={value}>
              {i > 0 && <line className="phc-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />}
              {!hideValues && <text className="phc-tick" x={left - 8} y={y(value) + 3} textAnchor="end">{formatQty(value)} h</text>}
            </g>
          ))}
          {points.map((p, i) => {
            const x = left + i * slot + (slot - barW) / 2;
            // One segment per computer, stacked from the bottom; a point without the split stays one bar.
            const parts = machines.length ? machineParts(p) : [{ machine: "", seconds: p.active_seconds || 0 }];
            let base = bottom;
            const label = keptDates[i] ? dateLabels[i] : null;
            return (
              <g
                key={p.bucket}
                className={`phc-column${hoverIdx === i ? " is-on" : ""}`}
                data-bucket={p.bucket}
                role="img"
                aria-label={hideValues
                  ? `${p.bucket}\n${t("values hidden", "liczby ukryte")}`
                  : `${p.bucket}\n` +
                    `${t("Active time", "Czas aktywny")}: ≈ ${duration(hours(p.active_seconds))} (${t("threshold", "próg")} ${idleGap}m)\n` +
                    machineParts(p).map(({ machine, seconds }) => `${machineName(machine)}: ≈ ${duration(hours(seconds))}\n`).join("") +
                    `${t("Sessions summed", "Suma sesji")}: ≈ ${duration(hours(p.session_seconds))}\n` +
                    `${workTimeLine(hours(p.active_seconds)) ?? ""}`}
                onMouseEnter={() => setHoverIdx(i)}
              >
                <rect className="phc-column-hit" x={left + i * slot} y={top - 18} width={slot} height={plotH + 18} />
                {parts.map(({ machine, seconds }) => {
                  const h = (plotH * hours(seconds)) / axis.top;
                  if (h <= 0) return null;
                  base -= h;
                  return (
                    <rect
                      key={machine}
                      className="phc-segment"
                      data-machine={machine || undefined}
                      x={x}
                      y={base}
                      width={barW}
                      height={Math.max(h, 0.5)}
                      fill={machine ? machineColor(machine) : "var(--violet)"}
                    />
                  );
                })}
                {showTotals && (p.active_seconds || 0) > 0 && (
                  <text className="phc-total" x={frame.center(i)} y={base - 6} textAnchor="middle">{formatQty(Math.round(hours(p.active_seconds) * 10) / 10)} h</text>
                )}
                {label && <text className="phc-date" x={frame.center(i)} y={H - 6} textAnchor="middle">{label}</text>}
              </g>
            );
          })}
          <g pointerEvents="none">
            <line x1={left} x2={right} y1={refY} y2={refY} stroke="var(--warn)" strokeWidth={1} strokeDasharray="4 3" opacity={0.8} />
            <text className="phc-note" x={right} y={refY - 4} textAnchor="end">{t("full time", "pełny etat")} {fullTime} h</text>
          </g>
          <line className="phc-axis" x1={left} x2={right} y1={bottom} y2={bottom} />
        </svg>
        {tip}
      </div>
      <div className="phc-legend">
        <span className="phc-legend-item" style={{ fontWeight: "var(--fw-semibold)" }} title={hideValues ? undefined : workTimeLine(hours(totalSeconds)) ?? undefined}>
          {t("total", "razem")} ≈ {hideValues ? MASK : duration(hours(totalSeconds))}
        </span>
        {machines.map((machine) => (
          <span key={machine} data-legend-machine={machine} className="phc-legend-item">
            <span className="phc-swatch" style={{ background: machineColor(machine) }} />
            <span>{machineName(machine)}</span>
            <span className="phc-legend-value">≈ {hideValues ? MASK : duration(hours(machineSeconds.get(machine) ?? 0))}</span>
          </span>
        ))}
        <span data-summed-sessions className="phc-legend-item is-key"
          title={t("Each session's own time added up; parallel sessions count separately.", "Czas każdej sesji dodany osobno; sesje równoległe liczą się oddzielnie.")}>
          {t("sessions summed", "suma sesji")} ≈ {hideValues ? MASK : duration(hours(summedSeconds))}
        </span>
      </div>
    </div>
  );
}
