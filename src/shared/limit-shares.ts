import type { CodexComparisonWindow as Window } from "./codex-accounting";
import { capacityFull, capacityIsLowerBound } from "./capacity-value";
import { canonicalPeriodPlan, isNoPlan } from "./period-end";
import { sourceMachine } from "./source-machine";

export interface PartialAccount {
  provider: string;
  account: string;
  reference: string | null;
}
export interface LimitShareEdit extends PartialAccount { partial: boolean; revision: string }
export interface LimitShareSettings { revision: string; rules: PartialAccount[] }
export interface LimitReference {
  plan: string;
  full: number;
  from: string;
  through: string;
  points: number;
  incomplete: boolean;
}
export interface LocalSample {
  id: string;
  plan: string | null;
  start: string;
  end: string;
  reset: string;
  through: string;
  used: number;
  local: number | null;
  incomplete: boolean;
  monitored_empty?: boolean;
  partial_start?: boolean;
  uncertain_end?: boolean;
}
export interface LocalCourse extends LocalSample {
  /** Recorded reading times and the cumulative priced portion for this computer. */
  course: [timeMs: number, amount: number][];
}
export interface ShareMeter {
  provider: string;
  account: string;
  counter: string;
  minutes: number;
  monitoring?: MonitoringSpan[];
  references: LimitReference[];
  recent: LocalSample[];
}
/** Inclusive observation times for this account on the current machine. */
export type MonitoringSpan = { first: number; last: number };
export interface LimitShares extends LimitShareSettings {
  machine: string;
  machines: string[];
  meters: ShareMeter[];
}

export const CURRENT_REFERENCE_MIN = 15;
/** A larger excess over the account reading means a wrong or outdated reference. */
export const ESTIMATE_TOLERANCE = 1.25;

/** Match the actual plan and known allowance regime, never a multiplier alone. */
function planKey(w: Window, role: "local" | "reference"): string | null {
  const promo = w.promotion;
  if (!w.plan || isNoPlan(w.plan) || w.plan_detail?.status !== "resolved" || w.declared_plan_meter_mismatch
    || w.manual_measurement || w.cycle_end_basis === "capacity_change") return null;
  const uncertain = w.cycle_end_basis === "uncertain";
  const from = Date.parse(w.start), through = Date.parse(w.end);
  // The next reset can be ambiguous even when the last paired reading is reliable.
  if (uncertain && (role === "reference" || !(Date.parse(w.cycle_start ?? w.start) <= from
    && from < through && through <= Date.parse(w.cycle_end ?? w.reset)))) return null;
  let factor = promo?.factor ?? null;
  if (uncertain && promo?.status === "uncertain") {
    // The whole-cycle promotion is unknown. Use only a boost covering the entire measured interval.
    const boosts = (w.promotion_periods ?? []).filter(p => Date.parse(p.start) < through && Date.parse(p.end) > from);
    const boost = boosts[0];
    if (boost && (boosts.length !== 1 || Date.parse(boost.start) > from || Date.parse(boost.end) < through
      || !Number.isFinite(boost.factor) || boost.factor <= 0)) return null;
    factor = boost?.factor ?? null;
  } else if (promo && promo.status !== "unknown" && (promo.status !== "configured" || !(Number(factor) > 0))) return null;
  return JSON.stringify([canonicalPeriodPlan(w.plan.toLowerCase()), w.plan_detail.multiplier, factor]);
}

/** Only the current meter above the threshold or a closed 0–100% sample can set the scale. */
export function limitReference(w: Window, now: number): LimitReference | null {
  const plan = planKey(w, "reference");
  const end = Date.parse(w.cycle_end ?? w.reset);
  if (!plan || !Number.isFinite(end) || !(Date.parse(w.start) <= now) || w.start_percent !== 0
    || w.start_basis === "partial" || w.observed_pp !== w.end_percent || w.end_percent > 100
    || (end > now ? !(w.observed_pp > CURRENT_REFERENCE_MIN) : w.observed_pp !== 100)) return null;
  const full = capacityFull(w, "api_standard");
  return full !== null && Number.isFinite(full) && full > 0
    ? { plan, full, from: w.start, through: w.end, points: w.observed_pp, incomplete: capacityIsLowerBound(w, "api_standard") }
    : null;
}

/** Sources are already account-resolved and restricted to the same meter sample as usage. */
export function localSource(name: string, { machine, machines }: Pick<LimitShares, "machine" | "machines">) {
  return sourceMachine(name, machines)?.toLowerCase() === machine.toLowerCase();
}

function monitoredEmpty(w: Window, machines: string[], monitoring: readonly MonitoringSpan[]): boolean {
  const first = Date.parse(w.first_probe?.ts ?? ""), last = Date.parse(w.end);
  if (!w.meter_sources?.includes("probe") || !w.probes || w.manual_measurement || w.manual_measurements?.length
    || w.start_basis === "partial" || w.start_percent !== 0 || w.observed_pp !== w.end_percent
    || !(w.end_percent >= 0 && w.end_percent <= 100 && Date.parse(w.start) <= first && first <= last
      && last <= Date.parse(w.cycle_end ?? w.reset))
    || !monitoring.some(span => span.first <= first && last <= span.last)) return false;
  // Missing, excluded or unpaired calls can belong to this machine. Never assign them to others.
  const evidence = w.evidence;
  if (!evidence || w.unpaired_events !== 0 || w.cycle_usage?.events !== w.usage.events
    || Object.values(evidence.excluded_events).some(n => n > 0)
    || evidence.sources.some(s => s.events > 0 && !w.sources.some(row => row.name === s.name && row.events === s.events))
    || evidence.declared_sources.some(s => s.observed === null)) return false;
  const latest = evidence.imports?.related[0];
  if (latest && (latest.has_error || latest.status !== "success")) return false;
  return w.sources.every(s => sourceMachine(s.name, machines) !== null)
    && w.sources.reduce((n, s) => n + s.events, 0) === w.usage.events;
}

export function localSample(w: Window, scope: Pick<LimitShares, "machine" | "machines">,
  monitoring: readonly MonitoringSpan[] = []): LocalSample {
  const sources = w.sources.filter(s => localSource(s.name, scope));
  const priced = sources.filter(s => s.events > s.unpriced_events);
  const value = priced.reduce((sum, s) => sum + (s.api_normalized ?? s.api_standard), 0);
  const empty = !sources.some(s => s.events > 0) && monitoredEmpty(w, scope.machines, monitoring);
  return { id: w.id, plan: planKey(w, "local"), start: w.cycle_start ?? w.start, end: w.cycle_end ?? w.reset, reset: w.reset,
    through: w.end, used: w.end_percent, local: empty ? 0 : priced.length && Number.isFinite(value) && value >= 0 ? value : null,
    ...(empty ? { monitored_empty: true } : {}),
    incomplete: sources.some(s => s.unpriced_events > 0),
    ...(w.cycle_end_basis === "uncertain" ? { uncertain_end: true } : {}),
    ...(w.start_basis === "partial" || w.start_percent !== 0 || w.observed_pp !== w.end_percent ? { partial_start: true } : {}) };
}

export function estimateLimitShare(sample: LocalSample, references: readonly LimitReference[]) {
  if (sample.monitored_empty && sample.local === 0)
    return { reason: null, percent: 0, reference: null, incomplete: false } as const;
  const reference = references.find(r => r.plan === sample.plan);
  if (!reference) return { reason: "reference" } as const;
  if (sample.local === null) return { reason: "traffic" } as const;
  const percent = sample.local / reference.full * 100;
  // Counters round down and the cost of a percent varies between cycles. The raw estimate is returned either way.
  if (!Number.isFinite(percent) || percent > Math.max(sample.used + 1, sample.used * ESTIMATE_TOLERANCE))
    return { reason: "conflict" } as const;
  return { reason: null, percent, reference, incomplete: sample.incomplete || reference.incomplete } as const;
}

/** The plan component of planKey, for matching a provider reading to a published sample. */
export function samplePlan(sample: LocalSample): string | null {
  return sample.plan ? JSON.parse(sample.plan)[0] : null;
}

/** A rounded meter may be below the estimate. Never invent a negative segment. */
export function splitLimitShare(sample: LocalSample, estimate: ReturnType<typeof estimateLimitShare>) {
  return estimate.reason === null && estimate.percent <= sample.used && sample.used <= 100
    ? { mine: estimate.percent, other: sample.used - estimate.percent, unused: 100 - sample.used }
    : null;
}
