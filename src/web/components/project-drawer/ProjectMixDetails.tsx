import { useI18n } from "../../lib/i18n";
import { compact, duration } from "../../lib/format";
import { formatMoney } from "../../lib/mixFormat";
import { EstimateTag } from "../ui";
import { ChartTip, type ChartTipRow } from "./ChartTip";
import { hours, MASK } from "./format";
import { formatPct, type ProjectMixModel } from "./mix-chart-model";

export function ProjectMixHover({ hover, hideValues, colorOf }: {
  hover: ProjectMixModel["hover"];
  hideValues: boolean;
  colorOf: (id: string) => string;
}) {
  const { t } = useI18n();
  if (!hover) return null;
  const { point, rows, amount, incomplete } = hover;
  const flag = incomplete ? <span data-billed-incomplete="" className="phc-tip-flag">{t("incomplete", "niepełne")}</span> : null;
  const tipRows: ChartTipRow[] = [
    ...rows.map((row) => ({ key: row.id, label: row.name, color: colorOf(row.id), muted: row.muted, value: hideValues ? MASK : row.value })),
    ...(amount !== null
      ? [{ key: "total", total: true, label: <>{t("Total", "Razem")}{flag}</>, value: hideValues ? MASK : formatMoney(amount) }]
      : flag ? [{ key: "total", total: true, label: flag, value: "" }] : []),
    { key: "time", muted: true, label: t("Active time", "Czas aktywny"), value: hideValues ? MASK : `≈ ${duration(hours(point.active_seconds))}` },
    { key: "tokens", muted: true, label: t("Tokens", "Tokeny"), value: hideValues ? MASK : compact(point.tokens) },
  ];
  return <ChartTip at={hover.x} title={hideValues ? <>{hover.label} <span className="ui-missing">· {t("values hidden", "liczby ukryte")}</span></> : hover.label} rows={tipRows} />;
}

export function ProjectMixLegend({ legend, hideValues, colorOf }: {
  legend: ProjectMixModel["legend"];
  hideValues: boolean;
  colorOf: (id: string) => string;
}) {
  const { t } = useI18n();
  const { pctMode, totalsIncomplete, anyUncovered } = legend;
  return (
    <div className="phc-legend">
      {legend.rows.map(({ id: k, name, amount, unit, capacity, peakPct }) => (
        <div key={k} data-legend-sub={k} className="phc-legend-item">
          <span className="phc-swatch" style={{ background: colorOf(k) }} />
          <span>{name}</span>
          {pctMode ? (
            capacity == null ? (
              <EstimateTag title={unit?.note || t("Window capacity calibration unavailable", "Brak kalibracji pojemności okna")}>{t("no measurement", "brak pomiaru")}</EstimateTag>
            ) : (
              <>
                <span className="phc-legend-value" title={t("Highest share of one window in a single period", "Największa część jednego okna w jednym okresie")}>
                  {hideValues ? MASK : `${t("peak", "szczyt")} ${formatPct(peakPct!)}`}
                </span>
                {capacity!.basis === "single" && <EstimateTag title={unit?.note}>{t("1 reading", "1 odczyt")}</EstimateTag>}
              </>
            )
          ) : (
            <span className="phc-legend-value">{hideValues ? MASK : amount == null ? t("not priced", "bez wyceny") : formatMoney(amount)}</span>
          )}
        </div>
      ))}
      {totalsIncomplete && (
        <span data-billed-incomplete="" className="phc-legend-item is-key"
          title={t("Some periods or subscriptions lack a complete price; their bars are outlined.", "Części okresów lub subskrypcji brakuje pełnej wyceny; ich słupki mają obrys.")}>
          <span className="phc-swatch is-incomplete" />{t("incomplete", "niepełne")}
        </span>
      )}
      {anyUncovered && (
        <span data-uncovered="" className="phc-legend-item is-key"
          title={t("Period before subscription data collection - this is not zero usage.", "Okres przed zbieraniem danych abonamentu — to nie jest zerowe zużycie.")}>
          <span className="phc-swatch is-uncovered" />{t("no data", "brak danych")}
        </span>
      )}
    </div>
  );
}
