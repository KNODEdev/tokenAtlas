import type { ReactNode } from "react";
import "./history-chart.css";

export interface ChartTipRow {
  key: string;
  label: ReactNode;
  value: ReactNode;
  color?: string;
  muted?: boolean;
  total?: boolean;
}

/** Floating read-out beside the hovered column; `at` is the column centre as a share of the plot width. */
export function ChartTip({ at, title, rows }: { at: number; title: ReactNode; rows: ChartTipRow[] }) {
  const style = at < 0.6 ? { left: `calc(${at * 100}% + var(--s-8))` } : { right: `calc(${(1 - at) * 100}% + var(--s-8))` };
  return (
    <div className="phc-tip" data-chart-tip="" style={style}>
      <div className="phc-tip-head">{title}</div>
      {rows.map((row) => (
        <div key={row.key} className={`phc-tip-row${row.muted ? " is-muted" : ""}${row.total ? " is-total" : ""}`}>
          <span>{row.color && <span className="phc-swatch" style={{ background: row.color }} />}{row.label}</span>
          <span>{row.value}</span>
        </div>
      ))}
    </div>
  );
}
