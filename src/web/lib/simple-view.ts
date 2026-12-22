import type { AllowanceRatio, AllowanceStats } from "../../shared/allowance-summary";
import type { GlobalUsageRow } from "../../shared/global-usage";
import { MIN_RATE_SPAN_PP, windowForecast } from "./codex-window-stats";
import { isUsageReviewRow, usageTotals, usageValue, type UsageMetric } from "./global-usage";
import { ALL_ACCOUNT, subscriptionName, type RosterCard } from "./roster";
import { windowCounters } from "./window-archive";
import { measuredEndPercent, flattenWindowCounters } from "./window-insights";
import type { RailWindow } from "./windows";

/**
 * The simple view (user approval 2026-12-22): one sentence per page over the facts the advanced view already reads.
 * Nothing here calculates usage or capacity again; it only decides which stored figure answers the page's question.
 */
const HOUR_MS = 3_600_000;
/** A meter counts as full from here, as in the typical windows (`measuredEndPercent`). */
const FULL_PERCENT = 99.5;
const TIGHT_PERCENT = 90;
const finite = (value: number | null | undefined): value is number => value != null && Number.isFinite(value);

export type LimitVerdict = "out" | "short" | "tight" | "enough";
/** Why a subscription has no verdict: no percent, an old reading, too little of the window, or a reset without a reading. */
export type LimitPending = "none" | "stale" | "early" | "reset";
export interface LimitOutlook {
  used: number | null;
  /** Percent computed from traffic instead of read from the account. */
  estimated: boolean;
  /** Percent at the reset at the current pace; null without a usable forecast. */
  projected: number | null;
  exhaustionIso: string | null;
  verdict: LimitVerdict | null;
  pending: LimitPending | null;
}

/** The window's length told by what is left of it; null while the reset is unknown. */
function spanHours(card: RosterCard): number | null {
  return finite(card.remainingHours) && finite(card.elapsedPercent) && card.elapsedPercent < 100
    ? card.remainingHours / (1 - card.elapsedPercent / 100) : null;
}

/** The current pace drawn to the reset: Codex's own window forecast, otherwise the account's percent on its time axis. */
function paceForecast(card: RosterCard, used: number, now: number): { fresh: boolean; projected: number | null; exhaustionIso: string | null } {
  const cycle = card.model?.current;
  if (cycle) return windowForecast(cycle, now);
  const span = spanHours(card), readAt = Date.parse(card.readAt ?? "");
  const maxAge = Math.min(6, Math.max(0.5, (span ?? 168) * 0.05));
  const fresh = !card.percentMeasured || !Number.isFinite(readAt) || (now - readAt) / HOUR_MS <= maxAge;
  const linear = card.projectedEndPercent ?? (finite(card.paceRatio) ? card.paceRatio * 100 : null);
  const projected = fresh && used >= MIN_RATE_SPAN_PP && (card.elapsedPercent ?? 0) > 1 && finite(linear) ? linear : null;
  const reset = Date.parse(card.resetIso ?? ""), from = card.percentMeasured && Number.isFinite(readAt) ? readAt : now;
  const eta = projected !== null && projected > 100 && projected > used && reset > from
    ? from + (100 - used) / (projected - used) * (reset - from) : NaN;
  return { fresh, projected, exhaustionIso: eta > now && eta < reset ? new Date(eta).toISOString() : null };
}

export function limitOutlook(card: RosterCard, now = Date.now()): LimitOutlook {
  const used = finite(card.usedPercent) ? card.usedPercent : null;
  const none = { used, estimated: used !== null && !card.percentMeasured, projected: null, exhaustionIso: null, verdict: null };
  if (used === null) return { ...none, pending: "none" };
  if (Date.parse(card.resetIso ?? "") <= now) return { ...none, pending: "reset" };
  // A full meter stays full until its reset, however old the reading is.
  if (card.spent || used >= FULL_PERCENT) return { ...none, verdict: "out", pending: null };
  const { fresh, projected, exhaustionIso } = paceForecast(card, used, now);
  if (!fresh) return { ...none, pending: "stale" };
  if (projected === null) return { ...none, pending: "early" };
  return { ...none, projected, exhaustionIso, pending: null,
    verdict: projected >= 100 ? "short" : projected >= TIGHT_PERCENT ? "tight" : "enough" };
}

/** Another limit of the same subscription that is close to its end: it stops the work as surely as the weekly one. */
export function nearLimits(card: RosterCard): Array<{ label: string; used: number }> {
  const fable = card.claude?.current?.percent_fable_measured;
  return [...(card.second ? [{ label: card.second.label, used: card.second.usedPercent }] : []), { label: "Fable", used: fable ?? null }]
    .filter((row): row is { label: string; used: number } => finite(row.used) && row.used >= TIGHT_PERCENT);
}

const RISK: Record<LimitVerdict, number> = { out: 3, short: 3, tight: 2, enough: 1 };
/** The card the page opens on: the one that runs out first, then the first one with a reading. */
export function defaultCard(cards: readonly RosterCard[], now = Date.now()): RosterCard | null {
  const ranked = cards.map((card, index) => ({ card, index, outlook: limitOutlook(card, now) }))
    .sort((a, b) => (b.outlook.verdict ? RISK[b.outlook.verdict] : 0) - (a.outlook.verdict ? RISK[a.outlook.verdict] : 0)
      || Number(b.outlook.used !== null) - Number(a.outlook.used !== null)
      || (b.outlook.projected ?? 0) - (a.outlook.projected ?? 0) || a.index - b.index);
  return ranked[0]?.card ?? null;
}
/** The subscription a simple page reads: the reader's choice while it has a card, otherwise the most urgent one. */
export function simpleAccount(selected: string, cards: readonly RosterCard[], now = Date.now()): string {
  return cards.some(card => card.id === selected) ? selected : defaultCard(cards, now)?.id ?? selected;
}
export function simpleCards(cards: readonly RosterCard[], visible: (key: string, group: string, active: boolean) => boolean): RosterCard[] {
  const active = cards.filter(card => card.id !== ALL_ACCOUNT && card.active);
  const shown = active.filter(card => visible(`card:${card.id}`, card.group, card.active));
  return shown.length ? shown : active;
}

/** Several subscriptions without a reading share one card, so they do not push the chart off the screen; the selected one keeps its own. */
export function splitSilent(cards: readonly RosterCard[], selected: string, now = Date.now()): { shown: RosterCard[]; silent: RosterCard[] } {
  const silent = cards.filter(card => card.id !== selected && limitOutlook(card, now).pending === "none");
  return silent.length > 1 ? { shown: cards.filter(card => !silent.includes(card)), silent } : { shown: [...cards], silent: [] };
}

/** "Claude Max 20×" while that tells the subscriptions apart; two accounts on one plan are named by account, without its
 *  domain while that is enough. `whole` keeps the full name: "Hide data" masks only names it knows whole. */
export function cardTitles(cards: readonly RosterCard[], productOf: (card: RosterCard) => string, planOf: (card: RosterCard) => string | null, whole = false):
  Map<string, { title: string; short: string }> {
  const product = cards.map(productOf), full = cards.map((card, index) => [product[index], planOf(card)].filter(Boolean).join(" "));
  const once = (values: readonly string[], value: string) => values.filter(other => other === value).length === 1;
  const named = cards.map((card, index) => `${product[index]} ${whole ? subscriptionName(card) : subscriptionName(card).split("@")[0]}`);
  return new Map(cards.map((card, index) => {
    const title = once(full, full[index]!) ? full[index]! : once(named, named[index]!) ? named[index]! : `${product[index]} ${subscriptionName(card)}`;
    return [card.id, { title, short: once(product, product[index]!) ? product[index]! : title }];
  }));
}

/** Windows of the subscription's headline counter, newest first; sublimits and shorter counters stay in the advanced view. */
export function headlineWindows(windows: readonly RailWindow[], hours: number | null): RailWindow[] {
  const hosts = windowCounters([...windows], "longest").filter(counter => !counter.isSublimit);
  return (hosts.find(counter => counter.windowHours === hours) ?? hosts[0])?.rows
    .filter(window => Number.isFinite(Date.parse(window.startIso ?? "")) && Number.isFinite(Date.parse(window.resetIso ?? ""))) ?? [];
}

export type ClosedWindowEnd =
  | { kind: "full"; hoursBeforeReset: number | null }
  /** `atMost`: the last reading is older than the window's end, so less may have been left. */
  | { kind: "left"; percent: number; atMost: boolean }
  | { kind: "unknown" };
export function closedWindowEnd(window: RailWindow): ClosedWindowEnd {
  if (!finite(window.usedPercent)) return { kind: "unknown" };
  const span = Date.parse(window.resetIso ?? "") - Date.parse(window.startIso ?? "");
  if (window.usedPercent >= FULL_PERCENT) {
    const crossed = window.shape?.find(point => point.pct >= FULL_PERCENT);
    return { kind: "full", hoursBeforeReset: crossed && span > 0 ? Math.max(0, 1 - crossed.t / 100) * span / HOUR_MS : null };
  }
  const [observation] = flattenWindowCounters([window]);
  return { kind: "left", percent: 100 - window.usedPercent, atMost: !observation || measuredEndPercent(observation) === null };
}

/* ---- Value ---- */

export interface ValueVerdict { factor: number; winner: "a" | "b" | "even"; bound: "≥" | "≤" | "≈" | null }
/** B ÷ A read as "which one gives more, and how many times"; an inverted ratio turns its bound around. */
export function valueVerdict(ratio: AllowanceRatio | null): ValueVerdict | null {
  if (!ratio || !finite(ratio.ratio) || ratio.ratio <= 0) return null;
  const inverted = ratio.ratio < 1, factor = inverted ? 1 / ratio.ratio : ratio.ratio;
  const bound = ratio.approximate ? "≈" : ratio.relation === null ? null : (ratio.relation === "≥") !== inverted ? "≥" : "≤";
  return { factor, winner: factor < 1.05 ? "even" : inverted ? "a" : "b", bound };
}
/** Change between the first and the last measured month; null when either is a lower bound, so the difference means nothing. */
export function allowanceChange(months: ReadonlyArray<{ month: string; stats: AllowanceStats }>): { from: string; percent: number } | null {
  const measured = months.filter(row => finite(row.stats.median) && row.stats.median > 0);
  const first = measured[0], last = measured.at(-1);
  if (!first || !last || first === last || first.stats.lower_bound || last.stats.lower_bound) return null;
  return { from: first.month, percent: (last.stats.median! / first.stats.median! - 1) * 100 };
}

/* ---- Usage ---- */

/** Same-length ranges side by side; null when the older one is not wholly recorded or holds no work. */
export function usageChange(rows: readonly GlobalUsageRow[], since: string, recordedSince: string | null, previousSince: string):
  { percent: number; metric: UsageMetric } | null {
  if (recordedSince === null || recordedSince > previousSince) return null;
  const work = rows.filter(row => !isUsageReviewRow(row));
  const now = usageTotals(work.filter(row => row.day >= since)), before = usageTotals(work.filter(row => row.day < since && row.day >= previousSince));
  // Dollars compare only when both sides are fully priced; tokens are always counted.
  const metric: UsageMetric = now.api_usd.unpriced_calls || before.api_usd.unpriced_calls ? "user_tokens" : "api_usd";
  const previous = usageValue(before, metric);
  return previous > 0 ? { percent: (usageValue(now, metric) / previous - 1) * 100, metric } : null;
}
