import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import type { ProjectMixModel } from "./mix-chart-model";
import "./history-chart.css";

export function ProjectMixPlot({ plot, hoverIdx, onHover, colorOf, tip }: {
  plot: ProjectMixModel["plot"];
  hoverIdx: number | null;
  onHover: (index: number | null) => void;
  colorOf: (id: string) => string;
  tip?: ReactNode;
}) {
  const { t } = useI18n();
  const { pctMode, W, H, left, right, padTop, bottom, limitY, yTicks, buckets } = plot;
  return (
    <div className="phc-plot">
      <svg
        className="phc-svg"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        onMouseLeave={() => onHover(null)}
      >
        <defs>
          {/* "No data" for a vendor: a quiet, sparse dot texture, so it reads as absence, not as a value. */}
          <pattern id="mix-uncovered" patternUnits="userSpaceOnUse" width="6" height="6">
            <circle cx="1.5" cy="1.5" r="0.8" fill="var(--line2)" opacity="0.7" />
          </pattern>
        </defs>
        {yTicks.map(({ y, label }, i) => (
          <g key={i}>
            {i > 0 && <line className="phc-grid" x1={left} x2={right} y1={y} y2={y} />}
            {label != null && <text className="phc-tick" x={left - 8} y={y + 3} textAnchor="end">{label}</text>}
          </g>
        ))}
        {buckets.map(({ point: p, index: i, x, barW, bars, incomplete, uncovered, tooltip, hasStack, incompleteRect, slotX, slot, center, totalLabel, date }) => (
          <g
            key={p.bucket}
            className={`phc-column${hoverIdx === i ? " is-on" : ""}`}
            data-pct-bucket={pctMode ? p.bucket : undefined}
            data-bucket={p.bucket}
            data-billed-incomplete={!pctMode && incomplete ? "" : undefined}
            data-uncovered={uncovered.length > 0 ? "" : undefined}
            data-uncovered-subs={!pctMode && uncovered.length > 0 ? uncovered.join(" ") : undefined}
            role="img"
            aria-label={tooltip}
            onMouseEnter={() => onHover(i)}
          >
            <rect className="phc-column-hit" x={slotX} y={padTop - 18} width={slot} height={bottom - padTop + 18} />
            {bars.map((bar) => pctMode ? (
              <rect
                key={bar.id}
                className="phc-segment"
                data-sub={bar.id!}
                data-pct={bar.pct!.toFixed(1)}
                data-single={bar.single ? "" : undefined}
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
                fill={colorOf(bar.id!)}
                fillOpacity={bar.single ? 0.45 : 1}
                stroke={bar.single ? colorOf(bar.id!) : undefined}
                strokeDasharray={bar.single ? "3 2" : undefined}
              />
            ) : (
              <rect
                key={bar.id ?? "total"}
                className="phc-segment"
                data-sub={bar.id ?? undefined}
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
                fill={bar.id == null ? "var(--accent)" : colorOf(bar.id)}
              />
            ))}
            {incompleteRect && (
              <rect
                data-billed-incomplete=""
                x={x}
                y={incompleteRect.y}
                width={barW}
                height={incompleteRect.height}
                fill="none"
                stroke="var(--warn)"
                strokeWidth={1}
                strokeDasharray="4 3"
                pointerEvents="none"
              />
            )}
            {/* Absence remains distinct from a measured zero and never textures an existing bar. */}
            {uncovered.length > 0 && !hasStack && (
              <rect
                data-uncovered=""
                x={x}
                y={padTop}
                width={barW}
                height={bottom - padTop}
                fill="url(#mix-uncovered)"
                stroke="var(--faint)"
                strokeWidth={1}
                strokeDasharray="2 3"
                pointerEvents="none"
              />
            )}
            {totalLabel && <text className="phc-total" x={center} y={totalLabel.y} textAnchor="middle">{totalLabel.text}</text>}
            {date && <text className="phc-date" x={center} y={H - 6} textAnchor="middle">{date}</text>}
          </g>
        ))}
        {pctMode && (
          <g pointerEvents="none">
            <line data-limit-line="" x1={left} x2={right} y1={limitY} y2={limitY} stroke="var(--muted)" strokeWidth={1} strokeDasharray="5 3" />
            <text data-limit-label="" className="phc-note" x={right} y={limitY - 4} textAnchor="end">{t("limit", "limit")} 100%</text>
          </g>
        )}
        <line className="phc-axis" x1={left} x2={right} y1={bottom} y2={bottom} />
      </svg>
      {tip}
    </div>
  );
}
