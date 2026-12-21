import { useMemo } from "react";
import type { RepoHistoryResponse } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { EmptyState, Td } from "../ui";
import { MASK } from "./format";

function isPartialMonth(month: string, since: string | null, until: string | null, currentMonth: string): boolean {
  if (month === currentMonth || (since?.startsWith(month) && since !== `${month}-01`)) return true;
  if (!until?.startsWith(month)) return false;
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return until < end.toISOString().slice(0, 10);
}

export function ProjectMonthlyIncrements({ history, hideValues }: { history: RepoHistoryResponse; hideValues: boolean }) {
  const { t, locale } = useI18n();
  const { monthFormat, numberFormat, hourFormat, minuteFormat } = useMemo(() => ({
    monthFormat: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
    numberFormat: new Intl.NumberFormat(locale),
    hourFormat: new Intl.NumberFormat(locale, { style: "unit", unit: "hour", unitDisplay: "narrow" }),
    minuteFormat: new Intl.NumberFormat(locale, { style: "unit", unit: "minute", unitDisplay: "narrow" }),
  }), [locale]);
  if (!history.points.length) return <EmptyState title={t("No recorded traffic in this range.", "Brak zarejestrowanego ruchu w tym zakresie.")} />;

  const currentMonth = new Date().toISOString().slice(0, 7);
  const formatActiveTime = (seconds: number) => {
    if (seconds > 0 && seconds < 60) return `<${minuteFormat.format(1)}`;
    const minutes = Math.round(seconds / 60);
    const inHours = Math.floor(minutes / 60);
    return inHours ? `${hourFormat.format(inHours)} ${minuteFormat.format(minutes % 60)}` : minuteFormat.format(minutes);
  };
  const inMonth = t("In month", "W miesiącu");
  const cumulative = t("Cumulative", "Narastająco");

  // The server sends sparse, chronological UTC buckets. Accumulate their unrounded measures.
  let totalTokens = 0;
  let totalActiveSeconds = 0;
  return <div className="ui-table-wrap">
    <table className="ui-table" aria-label={t("Monthly increments", "Przyrosty miesięczne")}>
      <colgroup span={1} />
      <colgroup span={2} />
      <colgroup span={2} />
      <thead>
        <tr>
          <th scope="col" rowSpan={2} className="ui-th" style={{ textAlign: "left" }}>{t("Month", "Miesiąc")}</th>
          <th scope="colgroup" colSpan={2} className="ui-th">{t("Tokens", "Tokeny")}</th>
          <th scope="colgroup" colSpan={2} className="ui-th" title={t(
            "Estimated active time with a {0} min idle threshold. Overlapping sessions count once per computer. Time across computers is added.",
            `Szacowany czas aktywny przy progu przerwy ${history.idle_gap_minutes} min. Sesje nakładające się na jednym komputerze liczą się raz. Czas różnych komputerów się sumuje.`,
            [history.idle_gap_minutes],
          )}>{t("Active time", "Czas aktywny")} (≈)</th>
        </tr>
        <tr>
          <th scope="col" className="ui-th" style={{ textAlign: "right" }}>{inMonth}</th>
          <th scope="col" className="ui-th" style={{ textAlign: "right" }}>{cumulative}</th>
          <th scope="col" className="ui-th" style={{ textAlign: "right" }}>{inMonth}</th>
          <th scope="col" className="ui-th" style={{ textAlign: "right" }}>{cumulative}</th>
        </tr>
      </thead>
      <tbody>
        {history.points.map(({ bucket, tokens, active_seconds }) => {
          totalTokens += tokens;
          totalActiveSeconds += active_seconds;
          return <tr key={bucket}>
            <th scope="row" className="ui-td" style={{ textAlign: "left", fontWeight: "var(--fw-medium)" }}>
              <time dateTime={bucket}>{monthFormat.format(new Date(`${bucket}-01T00:00:00Z`))}</time>
              {isPartialMonth(bucket, history.since, history.until, currentMonth) && <span className="ui-missing"> · {t("Partial month", "Część miesiąca")}</span>}
            </th>
            <Td align="right" mono>{hideValues ? MASK : numberFormat.format(tokens)}</Td>
            <Td align="right" mono>{hideValues ? MASK : numberFormat.format(totalTokens)}</Td>
            <Td align="right" mono>{hideValues ? MASK : formatActiveTime(active_seconds)}</Td>
            <Td align="right" mono>{hideValues ? MASK : formatActiveTime(totalActiveSeconds)}</Td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
