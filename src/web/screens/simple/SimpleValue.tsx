import { useMemo, useState } from "react";
import type { AllowanceCandidate, AllowanceSide } from "../../../shared/allowance-summary";
import type { BillingCycle } from "../../../shared/billing-cycles";
import { MonthsChart, sideName, type SideView } from "../../components/AllowanceSummary";
import { Bar, EmptyState, ErrorState, Field, HelpDot, LoadingCard, Selector } from "../../components/ui";
import { allowanceDefaults, allowanceRange, monthLabel, readAllowanceChoice, writeAllowanceChoice, type AllowanceChoice } from "../../lib/allowance-summary-view";
import { api } from "../../lib/api";
import { providerName } from "../../lib/capacity-compare";
import { capacityUnitFormat } from "../../lib/codex-capacity";
import { pct, signedPct } from "../../lib/format";
import { useI18n, type MessageTranslator } from "../../lib/i18n";
import { vendorColor, vendorShade } from "../../lib/model-colors";
import { allowanceChange, valueVerdict } from "../../lib/simple-view";
import { useAsync } from "../../lib/useAsync";
import { Claim, SimplePage, type SimplePageShell } from "./SimplePage";

const UNIT = "api_standard" as const, MONTHS = 3 as const;
interface PlanView extends SideView { short: string; candidate: AllowanceCandidate | undefined; use: number | null }

/** The newest finished billing cycle says how much of the paid allowance is used; the running one stands in without it. */
function usedShare(cycles: readonly BillingCycle[]): number | null {
  const newest = [...cycles].sort((a, b) => b.start.localeCompare(a.start));
  return newest.find(cycle => !cycle.current && cycle.used_pct !== null)?.used_pct ?? newest.find(cycle => cycle.current)?.to_date?.used_pct ?? null;
}
const timesText = (factor: number, locale: string) => `${factor.toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`;
const measuredMonths = (side: AllowanceSide) => (side.summary?.months ?? []).filter(month => month[UNIT].median !== null);

/** Value of the simple view: what a full weekly limit is worth, for one plan or two, from Value → Summary's own figures. */
export function SimpleValue({ shell, dataRevision }: { shell: SimplePageShell; dataRevision?: number }) {
  const { t, locale } = useI18n();
  // One remembered pair for both views, so "More analyses" opens on the same subscriptions.
  const [choice, setChoice] = useState<AllowanceChoice>(() => readAllowanceChoice());
  const choose = (next: Partial<AllowanceChoice>) => setChoice(current => { const merged = { ...current, ...next }; writeAllowanceChoice(merged); return merged; });
  const listed = useAsync(signal => api.allowanceCandidates(signal), [dataRevision], true);
  const billing = useAsync(signal => api.billingCycles(signal), [dataRevision], true);
  const candidates = listed.data?.candidates ?? [];
  const { a, b } = useMemo(() => allowanceDefaults(candidates, choice), [candidates, choice]);
  const { since, until } = allowanceRange(MONTHS);
  const [sideA, sideB] = [a, b].map(account => candidates.find(candidate => candidate.account === account));
  const read = useAsync(signal => a ? api.allowanceSummary({ a, a_counter: sideA?.counter, ...(b ? { b, b_counter: sideB?.counter } : {}), since, until, unit: UNIT }, signal)
    : Promise.resolve(null), [a, b, sideA?.counter, sideB?.counter, since, until, dataRevision], true);
  const body = read.data;
  // Whole dollars written like the price beside them.
  const format = { ...capacityUnitFormat(UNIT, locale), full: (value: number) => `$${Math.round(value).toLocaleString(locale)}` };
  const plans: PlanView[] = (body?.sides ?? []).map((side, index, all) => {
    const candidate = candidates.find(item => item.account === side.account), twins = all.length > 1 && all[0]!.provider === all[1]!.provider;
    const base = vendorColor(side.provider) ?? "var(--accent)", name = sideName(candidate, side);
    const sameName = all.length > 1 && all.every(other => sideName(candidates.find(item => item.account === other.account), other) === name);
    return { side, candidate, name: sameName ? `${name} · ${side.account}` : name, color: index === 1 && twins ? vendorShade(base, 2) : base,
      short: sameName ? side.account : twins ? name : providerName(side.provider),
      use: usedShare(billing.data?.accounts.find(item => item.account.toLowerCase() === side.account.toLowerCase())?.cycles ?? []) };
  });
  const options = candidates.map(candidate => {
    const name = sideName(candidate);
    return { value: candidate.account, label: candidates.filter(other => sideName(other) === name).length > 1 ? `${name} · ${candidate.account}` : name };
  });
  const measured = plans.some(plan => measuredMonths(plan.side).length > 0 || plan.side.summary?.partial?.[UNIT] != null);
  const controls = candidates.length > 1 && <>
    <Field label={t("Compare", "Porównaj")}><Selector ariaLabel={t("Subscription", "Subskrypcja")} value={a ?? ""} onChange={value => choose({ a: value })} options={options} /></Field>
    <Field label={t("with", "z")}><Selector ariaLabel={t("Compare with", "Porównaj z")} value={b ?? ""} onChange={value => choose({ b: value })}
      options={[{ value: "", label: t("nothing", "niczym") }, ...options.filter(option => option.value !== a)]} /></Field>
  </>;
  return <SimplePage {...shell} controls={controls}>
    {listed.error || read.error ? <ErrorState message={(listed.error ?? read.error)!} onRetry={listed.error ? listed.reload : read.reload} />
      : listed.data && !a ? <EmptyState title={t("No subscription with a weekly limit", "Brak subskrypcji z limitem tygodniowym")} />
      : !body ? <LoadingCard label={t("Loading cycles…", "Wczytywanie cykli…")} height={320} />
      : !measured ? <EmptyState title={t("No measured week in this range", "Brak zmierzonego tygodnia w tym zakresie")}
          detail={t("A week counts from 40% of the meter used.", "Tydzień liczy się od 40% zużytego licznika.")} />
      : <>
        <ValueClaim plans={plans} headline={body.headline} t={t} locale={locale} format={format} />
        <section className="simple-plans" aria-label={t("Plans", "Plany")}>{plans.map(plan => <Plan key={plan.side.account} plan={plan} t={t} locale={locale} format={format} />)}</section>
        <section aria-label={t("Weekly limit by month", "Tygodniowy limit według miesięcy")}>
          <div className="simple-head"><h3>{t("What a weekly limit was worth", "Ile wart był tygodniowy limit")}</h3></div>
          <MonthsChart sides={plans} ratios={body.ratios} unit={UNIT} format={format} t={t} locale={locale} ratioNote={ratio => {
            const verdict = valueVerdict(ratio);
            if (!verdict) return "";
            const winner = verdict.winner === "even" ? null : plans[verdict.winner === "a" ? 0 : 1]!.short;
            return [winner, verdict.bound, timesText(verdict.factor, locale)].filter(Boolean).join(" ");
          }} />
        </section>
      </>}
  </SimplePage>;
}

type Format = ReturnType<typeof capacityUnitFormat>;
function ValueClaim({ plans, headline, t, locale, format }: { plans: PlanView[]; headline: Parameters<typeof valueVerdict>[0]; t: MessageTranslator; locale: string; format: Format }) {
  const [first, second] = plans;
  const help = <HelpDot label={t("Where this figure comes from", "Skąd ta liczba")}>{t("What the work that uses up a whole weekly limit would cost at API prices, from your own traffic and the meter's readings. It is an estimate, not money saved.",
    "Tyle kosztowałaby w cenach API praca, która zużywa cały tygodniowy limit. Liczymy to z Twojego ruchu i odczytów licznika. To szacunek, nie oszczędność.")}</HelpDot>;
  const verdict = second ? valueVerdict(headline) : null;
  if (first && second && verdict && headline) {
    const month = monthLabel(headline.month, locale);
    const price = (plan: PlanView) => plan.candidate?.usd_per_month ?? null;
    const same = price(first) !== null && price(first) === price(second);
    const detail = t("A full weekly limit at API prices, {0}.", `Pełny tygodniowy limit w cenach API, ${month}.`, [month])
      + (same || price(first) === null || price(second) === null ? "" : ` ${first.short} $${price(first)}, ${second.short} $${price(second)} ${t("a month", "miesięcznie")}.`);
    if (verdict.winner === "even") return <Claim title={t("{0} and {1} give about the same", `${first.short} i ${second.short} dają mniej więcej tyle samo`, [first.short, second.short])} detail={detail} help={help} />;
    const [winner, other] = verdict.winner === "a" ? [first, second] : [second, first];
    const times = timesText(verdict.factor, locale);
    const bound = verdict.bound === "≥" ? t("at least {0}", `co najmniej ${times}`, [times]) : verdict.bound === "≤" ? t("at most {0}", `najwyżej ${times}`, [times])
      : verdict.bound === "≈" ? t("about {0}", `ok. ${times}`, [times]) : times;
    return <Claim help={help} detail={detail} title={same
      ? t("{0} gives {1} more for the same ${2}", `${winner.short} daje ${bound} więcej za te same $${price(first)}`, [winner.short, bound, price(first)!])
      : t("{0} gives {1} more than {2}", `${winner.short} daje ${bound} więcej niż ${other.short}`, [winner.short, bound, other.short])} />;
  }
  const lead = plans.find(plan => measuredMonths(plan.side).length > 0) ?? first!;
  const months = measuredMonths(lead.side), change = allowanceChange(months.map(month => ({ month: month.month, stats: month[UNIT] }))), last = months.at(-1);
  const detail = second ? t("The plans have no month with two measured weeks each, so they are not compared.", "Plany nie mają wspólnego miesiąca z dwoma zmierzonymi tygodniami, więc ich nie porównuję.")
    : last ? t("A full weekly limit at API prices, {0}.", `Pełny tygodniowy limit w cenach API, ${monthLabel(last.month, locale)}.`, [monthLabel(last.month, locale)]) : undefined;
  if (change) {
    const from = monthLabel(change.from, locale), by = pct(Math.abs(change.percent));
    return <Claim help={help} detail={detail} title={Math.abs(change.percent) < 5
      ? t("{0}'s limit has hardly changed", `Limit ${lead.short} prawie się nie zmienił`, [lead.short])
      : change.percent < 0 ? t("{0}'s limit is {1} smaller than in {2}", `Limit ${lead.short} zmalał o ${by} (od: ${from})`, [lead.short, by, from])
      : t("{0}'s limit is {1} bigger than in {2}", `Limit ${lead.short} wzrósł o ${by} (od: ${from})`, [lead.short, by, from])} />;
  }
  if (!last) return <Claim help={help} detail={t("The current window is not finished, so this is a first look.", "Bieżące okno jeszcze trwa, więc to wstępny obraz.")}
    title={t("{0}: no finished week measured yet", `${lead.short}: brak zmierzonego pełnego tygodnia`, [lead.short])} />;
  const worth = `${last[UNIT].lower_bound ? "≥" : "≈"} ${format.full(last[UNIT].median!)}`;
  return <Claim help={help} detail={detail} title={t("A full weekly limit of {0} is worth {1}", `Pełny tygodniowy limit ${lead.short} jest wart ${worth}`, [lead.short, worth])} />;
}

function Plan({ plan, t, locale, format }: { plan: PlanView; t: MessageTranslator; locale: string; format: Format }) {
  const months = measuredMonths(plan.side), last = months.at(-1), change = allowanceChange(months.map(month => ({ month: month.month, stats: month[UNIT] })));
  const missing = <span className="ui-missing">{t("no data", "brak danych")}</span>;
  const price = plan.candidate?.usd_per_month ?? null;
  return <article className="simple-plan">
    <div className="simple-plan-name"><span className="simple-dot" style={{ background: plan.color }} />{plan.name}</div>
    <div className="simple-plan-worth">
      {last ? <span className="ui-figure">{last[UNIT].lower_bound ? "≥" : "≈"} {format.full(last[UNIT].median!)}</span>
        : <span className="ui-missing">{plan.side.state === "preparing" ? t("preparing", "w przygotowaniu") : t("no measured week", "brak zmierzonego tygodnia")}</span>}
      <p>{t("what a full weekly limit is worth", "wart jest pełny limit na tydzień")}</p>
    </div>
    <dl className="simple-plan-facts">
      <div><dt>{t("You pay", "Płacisz")}</dt><dd>{price === null ? <span className="ui-missing">{t("no price", "brak ceny")}</span> : t("${0} / month", `$${price} / mies.`, [price])}</dd></div>
      <div><dt>{change ? t("Since {0}", `Od: ${monthLabel(change.from, locale)}`, [monthLabel(change.from, locale)]) : t("Change", "Zmiana")}</dt>
        <dd style={change && change.percent <= -25 ? { color: "var(--crit)" } : undefined}>{change ? signedPct(change.percent) : missing}</dd></div>
      <div title={t("Of the last finished billing month's limits", "Z limitów ostatniego zakończonego miesiąca rozliczeniowego")}><dt>{t("You use", "Wykorzystujesz")}</dt>
        <dd>{plan.use === null ? missing : <span className="simple-share">{pct(plan.use)}<Bar value={plan.use} color={plan.color} /></span>}</dd></div>
    </dl>
  </article>;
}
