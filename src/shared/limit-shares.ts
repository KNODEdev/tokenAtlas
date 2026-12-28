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
  partial_start?: boolean;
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
  references: LimitReference[];
  recent: LocalSample[];
}
export interface LimitShares extends LimitShareSettings {
  machine: string;
  machines: string[];
  meters: ShareMeter[];
}

export const CURRENT_REFERENCE_MIN = 15;
/** A larger excess over the account reading means a wrong or outdated reference. */
export const ESTIMATE_TOLERANCE = 1.25;

/** Match the actual plan and known allowance regime, never a multiplier alone. */
function planKey(w: Window): string | null {
  const promo = w.promotion;
  if (!w.plan || isNoPlan(w.plan) || w.plan_detail?.status !== "resolved" || w.declared_plan_meter_mismatch
    || w.manual_measurement || w.cycle_end_basis === "uncertain" || w.cycle_end_basis === "capacity_change"
    || promo && promo.status !== "unknown" && (promo.status !== "configured" || !(Number(promo.factor) > 0))) return null;
  return JSON.stringify([canonicalPeriodPlan(w.plan.toLowerCase()), w.plan_detail.multiplier, promo?.factor ?? null]);
}

/** Only the current meter above the threshold or a closed 0–100% sample can set the scale. */
export function limitReference(w: Window, now: number): LimitReference | null {
  const plan = planKey(w);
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

export function localSample(w: Window, scope: Pick<LimitShares, "machine" | "machines">): LocalSample {
  const sources = w.sources.filter(s => localSource(s.name, scope));
  const priced = sources.filter(s => s.events > s.unpriced_events);
  const value = priced.reduce((sum, s) => sum + (s.api_normalized ?? s.api_standard), 0);
  return { id: w.id, plan: planKey(w), start: w.cycle_start ?? w.start, end: w.cycle_end ?? w.reset, reset: w.reset,
    through: w.end, used: w.end_percent, local: priced.length && Number.isFinite(value) && value >= 0 ? value : null,
    incomplete: sources.some(s => s.unpriced_events > 0),
    ...(w.start_basis === "partial" || w.start_percent !== 0 || w.observed_pp !== w.end_percent ? { partial_start: true } : {}) };
}

export function estimateLimitShare(sample: LocalSample, references: readonly LimitReference[]) {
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
