import { createHmac, randomBytes } from "node:crypto";
import catalog from "../../../plans-catalog.json";
import { home, MACHINE } from "../../config/paths";
import { withReadSnapshot } from "../../db/analysis";
import { isCodexWindowMinutes } from "../../shared/codex-counters";
import { estimateLimitShare, samplePlan, splitLimitShare, type LimitShares } from "../../shared/limit-shares";
import { isFreePlan } from "../../shared/period-end";
import { matchPlanAlias, type PlansCatalog } from "../../shared/plan-catalog";
import type { CurrentLimit } from "../../web/lib/current-contract";
import { normPath } from "../account-scope";
import { railWindowHours } from "../claude-declared-windows";
import { sameReset } from "../limit-window-segments";
import { codexLimitCounter } from "../probe-limit-windows";
import { usageProviderOf } from "../report-subscriptions";
import { currentSnapshot, measurementMaxAgeMinutes, type CurrentContext } from "./http";

// Subscription IDs can be logins. References are comparable only within one server run.
const referenceSalt = randomBytes(32);
const localProfiles = [
  ["codex", ".codex", "Codex Main"],
  ["codex", ".codex-mr", "Codex MR"],
  ["codex", ".codex-pat", "Codex PAT"],
  ["claude", ".claude", "Claude"],
  ["gemini", ".gemini", "Gemini"],
  ["grok", ".grok", "Grok"],
] as const;

/** Discovery accounts include remembered profiles. Only the current scan proves a local binding. */
function profileLabels(ctx: CurrentContext) {
  const labels = new Map<string, string[]>();
  for (const [provider, folder, label] of localProfiles) {
    const discovery = provider === "codex" ? ctx.codexDiscovery : ctx.vendorDiscovery;
    if (!discovery) continue;
    const keys = new Set<string>();
    for (const profile of discovery.profiles) {
      if (profile.machine !== MACHINE || normPath(profile.home) !== normPath(home(folder))) continue;
      if ("vendor" in profile && profile.vendor !== provider) continue;
      const key = "identity" in profile ? profile.identity?.key : profile.key;
      if (key) keys.add(key);
    }
    if (keys.size !== 1) continue;
    const accounts = discovery.accounts.filter(a => !("vendor" in a) || a.vendor === provider);
    const matches = accounts.filter(a => keys.has(a.key));
    if (matches.length !== 1) continue;
    const id = matches[0]!.id.trim().toLowerCase();
    if (accounts.some(a => a.id.trim().toLowerCase() === id && !keys.has(a.key))) continue;
    const key = JSON.stringify([provider, id]);
    labels.set(key, [...(labels.get(key) ?? []), label]);
  }
  return labels;
}

// Never pass through provider strings or editable installation labels.
function publicPlan(provider: string, value: string | null) {
  if (!value) return null;
  if (isFreePlan(value)) return "free";
  const match = matchPlanAlias(catalog as PlansCatalog, provider, value);
  if (match.kind === "ok") return match.plan_id;
  return provider === "codex" && ["team", "business", "enterprise"].includes(value) ? value : null;
}
const kinds = new Set(["primary", "secondary", "weekly", "weekly_all", "weekly_scoped", "session",
  "seven_day", "five_hour", "monthly", "billing"]);
const groups = new Set(["codex", "codex_bengalfox", "base_model_inference", "weekly", "session", "subscription"]);
const scopes = new Set(["Fable", "Sonnet", "Opus", "GPT-5.3-Codex-Spark", "gpt-reserve", "Gemini 3.7 Flash (High)"]);
function instant(value: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}
function publicLimit(provider: string, limit: CurrentLimit) {
  const hours = railWindowHours(provider, limit.kind, limit.window_minutes);
  const measured_at = instant(limit.measured_at);
  const resets_at = instant(limit.resets_at);
  const freshness = !measured_at || (limit.resets_at != null && !resets_at) ? "unknown" : limit.freshness;
  const usable = freshness === "fresh" || freshness === "stale";
  const number = (value: number | null) => usable && Number.isFinite(value) ? value : null;
  return {
    source: "provider_meter", kind: kinds.has(limit.kind) ? limit.kind : "unknown",
    group: limit.group && groups.has(limit.group) ? limit.group : limit.group == null ? null : "unknown",
    scope: limit.scope && scopes.has(limit.scope) ? limit.scope : limit.scope == null ? null : "unknown",
    window_minutes: hours != null && hours > 0 ? limit.window_minutes ?? hours * 60 : null,
    plan: publicPlan(provider, limit.plan), measured_at, resets_at, freshness,
    used_percent: number(limit.used_percent), remaining_percent: number(limit.remaining_percent),
    used: number(limit.used), remaining: number(limit.remaining), allowance: number(limit.allowance),
    rate_limit_reached: usable && typeof limit.rate_limit_reached === "boolean" ? limit.rate_limit_reached : null,
  };
}

type ReadShares = ((now: number) => LimitShares) | null;
function publishedShares(load: ReadShares, now: number, ready: boolean) {
  if (!ready) return "snapshot_not_ready";
  if (!load) return "local_history_disabled";
  try { return load(now); }
  catch { return "shares_unavailable"; }
}

function shareFields(shares: ReturnType<typeof publishedShares>, provider: string, account: string,
  limit: ReturnType<typeof publicLimit>, now: number) {
  const unavailable = (reason: string) => ({
    own_estimated_percent: null, other_estimated_percent: null,
    share: { status: "unavailable", reason, source: null, window_start: null, through: null },
  });
  if (typeof shares === "string") return unavailable(shares);
  const rules = shares.rules.filter(r => r.provider === provider && r.account === account);
  if (!rules.length) return unavailable("not_configured");
  if (rules.length !== 1) return unavailable("ambiguous_rule");
  if (limit.freshness !== "fresh") return unavailable(limit.freshness);
  const minutes = limit.window_minutes;
  if (!minutes || !limit.resets_at || !limit.measured_at || limit.used_percent == null || limit.remaining_percent == null)
    return unavailable("missing_reading");
  if (limit.used_percent < 0 || limit.used_percent > 100 || Math.abs(limit.used_percent + limit.remaining_percent - 100) > 1e-8)
    return unavailable("reading_mismatch");
  if (limit.scope !== null || limit.kind === "unknown" || limit.group === "unknown"
    || provider === "codex" && (limit.group !== "codex" || !isCodexWindowMinutes(minutes)))
    return unavailable("unsupported_counter");
  const counter = provider === "codex" && isCodexWindowMinutes(minutes)
    ? codexLimitCounter(minutes) : JSON.stringify([limit.kind, limit.group ?? "", minutes]);
  const meters = shares.meters.filter(m => m.provider === provider && m.account === account
    && m.counter === counter && m.minutes === minutes);
  if (meters.length !== 1) return unavailable("missing_counter");
  const meter = meters[0]!;
  const samples = meter.recent.filter(s => sameReset(s.reset, limit.resets_at) && Date.parse(s.start) <= now
    && now < Date.parse(s.end) && now < Date.parse(s.reset));
  if (samples.length !== 1) return unavailable("window_mismatch");
  const sample = samples[0]!;
  if (!rules[0]!.reference && !sample.monitored_empty) return unavailable("missing_reference");
  // Session and provider observations can reach the same meter at different times.
  const start = Date.parse(sample.start), through = Date.parse(sample.through), measured = Date.parse(limit.measured_at);
  if (!(start <= through && through <= now && start <= measured && measured <= now) || sample.used !== limit.used_percent)
    return unavailable("reading_mismatch");
  if (now - through > measurementMaxAgeMinutes(provider) * 60_000) return unavailable("stale_sample");
  if (!limit.plan || publicPlan(provider, samplePlan(sample)) !== limit.plan) return unavailable("plan_mismatch");
  const estimate = estimateLimitShare(sample, meter.references);
  if (estimate.reason === "reference") return unavailable(meter.references.length ? "reference_mismatch" : "missing_reference");
  if (estimate.reason === "traffic") return unavailable("no_priced_traffic");
  if (estimate.reason === "conflict") return unavailable("estimate_exceeds_reading");
  if (estimate.incomplete) return unavailable("incomplete_pricing");
  if (sample.partial_start) return unavailable("partial_window");
  const split = splitLimitShare(sample, estimate);
  if (!split) return unavailable("estimate_exceeds_reading");
  return {
    own_estimated_percent: split.mine, other_estimated_percent: split.other,
    share: { status: "estimated", reason: null, source: sample.monitored_empty ? "monitored_no_local_calls" : "published_local_traffic_and_reference",
      window_start: instant(sample.start), through: instant(sample.through) },
  };
}

function agentSnapshot(ctx: CurrentContext, now: string, load: ReadShares) {
  const snapshot = currentSnapshot(ctx, now, undefined, 32);
  const at = Date.parse(now);
  const shares = publishedShares(load, at, snapshot.status === "ready");
  const labels = profileLabels(ctx);
  return {
    schema_version: 1, as_of: now, generated_at: instant(snapshot.generated_at), status: snapshot.status,
    accounts: snapshot.data.subscriptions.map(sub => {
      const provider = usageProviderOf(sub.vendor) ?? "unknown";
      const key = JSON.stringify([sub.vendor, sub.id]);
      const limits = sub.limits.map(raw => {
        const limit = publicLimit(provider, raw);
        return { ...limit, ...shareFields(shares, provider, sub.id, limit, at) };
      });
      const latest = limits.filter(l => l.freshness === "fresh" && l.measured_at === limits[0]?.measured_at);
      const plans = new Set(latest.map(l => l.plan).filter(Boolean));
      return {
        account_ref: createHmac("sha256", referenceSalt).update(key).digest("hex").slice(0, 24),
        provider, profiles: sub.declaration_conflict ? [] : labels.get(key) ?? [],
        plan: plans.size === 1 ? [...plans][0]! : null,
        declaration_conflict: sub.declaration_conflict, clock_warning: Boolean(sub.clock_warning),
        last_error_at: instant(sub.latest_error?.measured_at ?? null),
        limits_truncated: sub.limits_truncated, limits,
      };
    }),
  };
}

export function handleAgentLimits(ctx: CurrentContext, req: Request, load: ReadShares): Response {
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== url.origin) || (site && site !== "same-origin" && site !== "none"))
    return Response.json({ code: "local_only" }, { status: 403 });
  if (req.method !== "GET") return Response.json({ code: "get_only" }, { status: 405, headers: { Allow: "GET" } });
  if (url.search) return Response.json({ code: "unexpected_query" }, { status: 400 });
  try {
    const snapshot = withReadSnapshot(ctx.sqlite, () => agentSnapshot(ctx, new Date().toISOString(), load));
    return Response.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    // Database exceptions may include private paths or source data.
    return Response.json({ code: "snapshot_unavailable" }, { status: 503 });
  }
}
