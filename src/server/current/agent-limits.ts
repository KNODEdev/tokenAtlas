import { createHmac, randomBytes } from "node:crypto";
import catalog from "../../../plans-catalog.json";
import { home, MACHINE } from "../../config/paths";
import { isFreePlan } from "../../shared/period-end";
import { matchPlanAlias, type PlansCatalog } from "../../shared/plan-catalog";
import type { CurrentLimit } from "../../web/lib/current-contract";
import { normPath } from "../account-scope";
import { railWindowHours } from "../claude-declared-windows";
import { usageProviderOf } from "../report-subscriptions";
import { currentSnapshot, type CurrentContext } from "./http";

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
    kind: kinds.has(limit.kind) ? limit.kind : "unknown",
    group: limit.group && groups.has(limit.group) ? limit.group : limit.group == null ? null : "unknown",
    scope: limit.scope && scopes.has(limit.scope) ? limit.scope : limit.scope == null ? null : "unknown",
    window_minutes: hours != null && hours > 0 ? limit.window_minutes ?? hours * 60 : null,
    plan: publicPlan(provider, limit.plan), measured_at, resets_at, freshness,
    used_percent: number(limit.used_percent), remaining_percent: number(limit.remaining_percent),
    used: number(limit.used), remaining: number(limit.remaining), allowance: number(limit.allowance),
    rate_limit_reached: usable && typeof limit.rate_limit_reached === "boolean" ? limit.rate_limit_reached : null,
  };
}

function agentSnapshot(ctx: CurrentContext, now: string) {
  const snapshot = currentSnapshot(ctx, now, undefined, 32);
  const labels = profileLabels(ctx);
  return {
    schema_version: 1, as_of: now, generated_at: instant(snapshot.generated_at), status: snapshot.status,
    accounts: snapshot.data.subscriptions.map(sub => {
      const provider = usageProviderOf(sub.vendor) ?? "unknown";
      const key = JSON.stringify([sub.vendor, sub.id]);
      const limits = sub.limits.map(limit => publicLimit(provider, limit));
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

export function handleAgentLimits(ctx: CurrentContext, req: Request): Response {
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== url.origin) || (site && site !== "same-origin" && site !== "none"))
    return Response.json({ code: "local_only" }, { status: 403 });
  if (req.method !== "GET") return Response.json({ code: "get_only" }, { status: 405, headers: { Allow: "GET" } });
  if (url.search) return Response.json({ code: "unexpected_query" }, { status: 400 });
  try {
    return Response.json(agentSnapshot(ctx, new Date().toISOString()), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    // Database exceptions may include private paths or source data.
    return Response.json({ code: "snapshot_unavailable" }, { status: 503 });
  }
}
