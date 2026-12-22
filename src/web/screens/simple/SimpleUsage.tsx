import { useMemo, useState } from "react";
import { Bar, EmptyState, ErrorState, GhostButton, KpiStrip, LoadingCard, Table, TableColGroup, TableRow, Tabs, Td, Th } from "../../components/ui";
import { withUnit } from "../../components/WindowStatusCard";
import { api } from "../../lib/api";
import { compact, dayMonth, pct, usageModelLabel, usd } from "../../lib/format";
import { isUsageReviewRow, usageDateRange, usageModelKey, usagePeriods, usageProviderColor, usageSeries, usageTotals, usageValue, type UsageTotals } from "../../lib/global-usage";
import { useI18n } from "../../lib/i18n";
import { useRecordedRange } from "../../lib/recorded-range";
import { usageChange } from "../../lib/simple-view";
import { useAsync } from "../../lib/useAsync";
import { UsageChart, UsageLegend } from "../Usage";
import { Claim, SimplePage, type SimplePageShell } from "./SimplePage";

export type SimpleRange = "7" | "30";
const TOP_MODELS = 6;
export function RangeTabs({ range, onRange }: { range: SimpleRange; onRange: (range: SimpleRange) => void }) {
  const { t } = useI18n();
  return <Tabs value={range} onChange={onRange} options={[{ value: "7", label: t("7 days", "7 dni") }, { value: "30", label: t("30 days", "30 dni") }]} />;
}
/** "$1,234.50", marked when some of its calls have no price; words when none has. */
export function apiValue(totals: Pick<UsageTotals, "api_usd">, missing: string): string {
  const { subtotal, priced_calls: priced, unpriced_calls: unpriced } = totals.api_usd;
  return priced === 0 && unpriced > 0 ? missing : `${unpriced > 0 ? "≥ " : ""}${usd(subtotal)}`;
}

/** Usage of the simple view: more or less than before, day by day, and which models did the work. Reads Usage's own report. */
export function SimpleUsage({ shell, range, onRange }: { shell: SimplePageShell; range: SimpleRange; onRange: (range: SimpleRange) => void }) {
  const { t } = useI18n();
  const days = Number(range);
  const [picked, setPicked] = useState<string | null>(null);
  const { since, until } = usageDateRange(days), { since: previousSince } = usageDateRange(days * 2);
  // One read of both ranges: the older half only answers "more or less than before".
  const report = useAsync(signal => api.globalUsage({ since: previousSince, until }, signal), [previousSince, until], true);
  const recorded = useRecordedRange(true, undefined, false);
  const data = report.data?.since === previousSince && report.data.until === until ? report.data : null;
  const work = useMemo(() => (data?.rows ?? []).filter(row => row.day >= since && !isUsageReviewRow(row)), [data, since]);
  const totals = useMemo(() => usageTotals(work), [work]);
  const day = picked && picked >= since && picked <= until ? picked : null;
  const change = data ? usageChange(data.rows, since, recorded.data?.since ?? null, previousSince) : null;
  const noPrice = t("no price", "brak ceny");
  const metric = totals.api_usd.priced_calls > 0 ? "api_usd" as const : "user_tokens" as const;
  const periods = useMemo(() => usagePeriods(work, since, until, "day", "provider", metric), [work, since, until, metric]);
  const series = useMemo(() => usageSeries(work, "provider"), [work]);
  const total = usageValue(totals, metric);
  const shares = useMemo(() => {
    const sums = new Map<string, number>();
    for (const row of work) sums.set(row.provider, (sums.get(row.provider) ?? 0) + usageValue(row, metric));
    return new Map([...sums].map(([key, value]) => [key, total > 0 ? value / total : 0]));
  }, [work, metric, total]);
  const activeDays = new Set(work.filter(row => usageValue(row, "user_tokens") > 0).map(row => row.day)).size;
  const rangeText = t("Last {0} days, all subscriptions.", `Ostatnie ${days} dni, wszystkie subskrypcje.`, [days]);
  const by = change ? pct(Math.abs(change.percent)) : "";
  const tokens = change?.metric === "user_tokens";
  const claim = !change ? t("{0} at API prices", `${apiValue(totals, noPrice)} w cenach API`, [apiValue(totals, noPrice)])
    : Math.abs(change.percent) < 3 ? t("About as much as in the {0} days before", `Mniej więcej tyle co w poprzednich ${days} dniach`, [days])
    : change.percent > 0 ? tokens ? t("{0} more tokens than in the {1} days before", `O ${by} więcej tokenów niż w poprzednich ${days} dniach`, [by, days])
      : t("{0} more than in the {1} days before", `O ${by} więcej niż w poprzednich ${days} dniach`, [by, days])
    : tokens ? t("{0} fewer tokens than in the {1} days before", `O ${by} mniej tokenów niż w poprzednich ${days} dniach`, [by, days])
      : t("{0} less than in the {1} days before", `O ${by} mniej niż w poprzednich ${days} dniach`, [by, days]);
  return <SimplePage {...shell} controls={<RangeTabs range={range} onRange={next => { setPicked(null); onRange(next); }} />}>
    {report.error ? <ErrorState message={report.error} onRetry={report.reload} />
      : !data ? <LoadingCard label={t("Loading saved usage", "Wczytuję zapisane zużycie")} height={320} />
      : !work.length ? <EmptyState title={t("No recorded usage in this range", "Brak zapisanego zużycia w tym zakresie")}
          detail={t("This does not establish zero usage. Check your sources and background progress.", "To nie potwierdza zerowego zużycia. Sprawdź źródła i postęp pracy w tle.")} />
      : <>
        <Claim title={claim} detail={rangeText} />
        <KpiStrip columns={3} items={[
          { label: t("Value at API prices", "Wartość w cenach API"), value: apiValue(totals, noPrice),
            title: t("What this work would cost at API prices, not what you paid.", "Tyle kosztowałaby ta praca w cenach API; to nie jest kwota, którą płacisz.") },
          { label: t("Tokens", "Tokeny"), value: withUnit(compact(usageValue(totals, "user_tokens"))) },
          { label: t("Days with work", "Dni z pracą"), value: t("{0} of {1}", `${activeDays} z ${days}`, [activeDays, days]) },
        ]} />
        <section aria-label={t("Day by day", "Dzień po dniu")}>
          <div className="simple-head"><h3>{t("Day by day", "Dzień po dniu")}</h3><UsageLegend series={series} shares={shares} /></div>
          <UsageChart periods={periods} series={series} metric={metric} group="day" selected={day} onSelect={setPicked} />
        </section>
        <section aria-label={t("Models", "Modele")}>
          <div className="simple-head"><h3>{t("Models", "Modele")}{day ? ` · ${dayMonth(day)}` : ""}</h3>
            {day && <GhostButton onClick={() => setPicked(null)}>{t("Whole period", "Cały okres")}</GhostButton>}</div>
          <ModelTable rows={day ? work.filter(row => row.day === day) : work} metric={metric} noPrice={noPrice} />
        </section>
      </>}
  </SimplePage>;
}

function ModelTable({ rows, metric, noPrice }: { rows: Parameters<typeof usageTotals>[0]; metric: "api_usd" | "user_tokens"; noPrice: string }) {
  const { t } = useI18n();
  const byModel = new Map<string, typeof rows>();
  for (const row of rows) byModel.set(usageModelKey(row), [...byModel.get(usageModelKey(row)) ?? [], row]);
  const models = [...byModel].map(([key, items]) => ({ key, provider: items[0]!.provider, name: usageModelLabel(items[0]!.model ?? t("unknown model", "nieznany model")), totals: usageTotals(items) }))
    .sort((a, b) => usageValue(b.totals, metric) - usageValue(a.totals, metric) || b.totals.tokens - a.totals.tokens);
  const rest = models.slice(TOP_MODELS);
  const shown = rest.length < 2 ? models : [...models.slice(0, TOP_MODELS), { key: "rest", provider: "", name: t("Other models ({0})", `Pozostałe modele (${rest.length})`, [rest.length]),
    totals: usageTotals(rows.filter(row => rest.some(model => model.key === usageModelKey(row)))) }];
  const total = usageValue(usageTotals(rows), metric);
  return <Table tableId="simple-usage-models" fixed><TableColGroup><col style={{ width: "32%" }} /><col style={{ width: "36%" }} /><col /><col /></TableColGroup><thead><tr><Th>{t("Model", "Model")}</Th>
    <Th>{metric === "api_usd" ? t("Share of value", "Udział w wartości") : t("Share of tokens", "Udział w tokenach")}</Th>
    <Th align="right">{t("Tokens", "Tokeny")}</Th><Th align="right">{t("API value", "Wartość API")}</Th></tr></thead>
    <tbody>{shown.map(model => {
      const share = total > 0 ? usageValue(model.totals, metric) / total * 100 : 0;
      return <TableRow key={model.key}><Td>{model.name}</Td>
        <Td><span className="simple-share"><Bar value={share} color={model.provider ? usageProviderColor(model.provider) : "var(--muted)"} /><span className="mono">{pct(share)}</span></span></Td>
        <Td mono align="right">{compact(usageValue(model.totals, "user_tokens"))}</Td><Td mono align="right">{apiValue(model.totals, noPrice)}</Td></TableRow>;
    })}</tbody></Table>;
}
