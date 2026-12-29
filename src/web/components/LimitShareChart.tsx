import { useRef, useState } from "react";
import type { CodexComparisonWindow } from "../../shared/codex-accounting";
import { CURRENT_REFERENCE_MIN } from "../../shared/limit-shares";
import { capacityPeriodLabel } from "../lib/codex-capacity";
import { useI18n } from "../lib/i18n";
import { ChartExportControls } from "./ChartExport";
import { estimatedPercent, ShareBar, useShareReader } from "./LimitShare";
import { Disclosure, HelpBlock, HelpDot } from "./ui";

const PREVIEW_ROWS = 6;

/** Match the cycle list's filters. The axis is always one whole allowance, independent of price and token scales. */
export function LimitShareChart({ windows, provider, counter }: {
  windows: CodexComparisonWindow[]; provider?: string; counter?: string;
}) {
  const { t, locale } = useI18n();
  const read = useShareReader();
  const [expanded, setExpanded] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  const rows = [...windows].reverse().flatMap(cycle => {
    const view = read({ account: cycle.account, provider, counter, cycle });
    return view ? [{ cycle, view }] : [];
  });
  if (!rows.some(row => row.view.split)) return null;
  const shown = expanded ? rows : rows.slice(0, PREVIEW_ROWS);
  const references = new Set(shown.flatMap(row => row.view.split?.reference ?? []));
  const title = t("Share of the full limit by cycle", "Udział w pełnym limicie według cyklu");
  const percent = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 }) + "%";
  return <section className="capacity-section" aria-label={title}>
    <div ref={target} className="limit-share-chart">
      <div className="capacity-section-head">
        <h3>{title}</h3>
        <HelpDot label={title}>
          <HelpBlock>{t("Each bar is 100% of one limit. Mine estimates this computer’s usage against the full reference allowance. Other usage is the difference from the account meter and includes estimation error.",
            "Cały pasek odpowiada 100% limitu. „Moje” to szacunek zużycia na tym komputerze względem pełnego limitu wzorca. Pozostałe zużycie to różnica względem licznika konta, która obejmuje też błąd oszacowania.")}</HelpBlock>
          <HelpBlock>{t("Estimates use priced traffic. When the current reference cycle exceeds {0}%, its estimated capacity replaces the last full cycle for every matching row.",
            `Szacunki obejmują wyceniony ruch. Po przekroczeniu ${CURRENT_REFERENCE_MIN}% w bieżącym cyklu wzorca jego szacowana pojemność zastępuje ostatni pełny cykl we wszystkich zgodnych wierszach.`, [CURRENT_REFERENCE_MIN])}</HelpBlock>
        </HelpDot>
        {references.size === 1 && <span className="capacity-section-sub">{t("Reference", "Wzorzec")} · {[...references][0]}</span>}
        <ChartExportControls targetRef={target} title={title} />
      </div>
      <div className="limit-share-grid mono">
        <div className="limit-share-row limit-share-header">
          <span>{t("Cycle · UTC", "Cykl · UTC")}</span>
          <span>{t("Used", "Zużyte")}</span>
          <span className="limit-share-scale" aria-hidden="true">{[0, 25, 50, 75, 100].map(n => <span key={n}>{n}%</span>)}</span>
          <span><i className="limit-share-mine" />{t("Mine", "Moje")}</span>
          <span><i className="limit-share-other" />{t("Other usage", "Pozostałe zużycie")}</span>
          <span><i className="limit-share-unused" />{t("Unused", "Wolne")}</span>
        </div>
        {shown.map(({ cycle, view }) => {
          const { split } = view;
          return <div key={cycle.id} className="limit-share-row" title={view.title}>
            <span>{capacityPeriodLabel(cycle, locale)}</span>
            <span>{percent(cycle.end_percent)}</span>
            <span className="limit-share-plot">{split ? <ShareBar split={split} /> : "—"}</span>
            <strong>{split ? estimatedPercent(split.mine, locale, split.full === null) : "—"}</strong>
            <span>{split ? estimatedPercent(split.other, locale, split.full === null) : "—"}</span>
            <span>{percent(100 - cycle.end_percent)}</span>
          </div>;
        })}
      </div>
    </div>
    {rows.length > PREVIEW_ROWS && <Disclosure open={expanded} onToggle={() => setExpanded(!expanded)}>
      {expanded ? t("Show fewer cycles", "Pokaż mniej cykli") : t("Show all cycles", "Pokaż wszystkie cykle")} · {rows.length}
    </Disclosure>}
  </section>;
}
