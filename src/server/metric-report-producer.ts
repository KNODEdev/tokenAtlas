import { selectMetricSpeedCohort } from "../shared/metric-report-method";
import { loadPeriods, PLAN_PERIODS } from "../db/period-store";
import { planPeriodIndex } from "./account-periods";
import { capacityPromotionForSpan } from "./codex-promotions";
import {
  metricDependencyStamp,
  metricRevisionTouches,
} from "./metric-report-freshness";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AppContext } from "./app-context-types";
import { handleCapacityCycles } from "./capacity-cycles";
import type { CapacityCyclesResponse } from "../shared/capacity-cycles";
import { accountResolverOf } from "./account-scope";
import { readModeSpeedHours } from "./model-speed-read";
import { readFirstTokenTimes } from "./first-token-read";
import { modelSpeedSeries } from "./model-speed";
import { codexLedgerReadContext } from "../db/codex-ledger-adapters";
import { emptyFirstToken, mergeFirstToken } from "../shared/first-token";
import { metricPeriods, METRIC_REPORT_METHOD } from "../shared/metric-report";
import type {
  MetricReportEvidence,
  SpeedReportPeriod,
} from "../shared/metric-report-method";
import { resolvePlanFacts, resolvePlanVersion } from "../shared/plan-catalog";
import { withReadSnapshotAsync } from "../db/analysis";
import { assessWindowQuality } from "../shared/subscription-quality";
import {
  claudeCapacityPerPoint,
  claudeCodeCapacityForWindow,
} from "../shared/claude-capacity-result";
import { claudeShareNeverReported } from "../shared/claude-code-capacity";
import {
  metricHash,
  storeMetricReport,
  latestMetricReportEntry,
  metricReportRoot,
  metricPeriodEntries,
  markMetricReportFreshness,
  withMetricCaptureLock,
} from "./metric-report-store";
import { historyAccessAllowed } from "../config/onboarding";
import { capacityCycleProducerContext } from "./capacity-cycle-producer";
import type { CurrentConfig } from "./current/registry";
import type { RateCard } from "./pricing";
import { loadPlans } from "./plans";
import { loadPlansCatalog } from "./plans-catalog";

/** Dedicated background/fixture connections only: the frozen input spans a single SQLite read snapshot. */
export async function collectMetricEvidence(
  ctx: AppContext,
  scope: { account: string; provider: string; asOf: string },
): Promise<MetricReportEvidence> {
  return withReadSnapshotAsync(ctx.sqlite, async () => {
    const periods = metricPeriods(scope.asOf),
      resolver = accountResolverOf(ctx);
    const classify =
      scope.provider === "codex"
        ? (tier: string | null, day: string) =>
            codexLedgerReadContext(ctx.rateCards).policy.classify(tier, day)
        : undefined;
    const until = new Date(Date.parse(scope.asOf) - 86400000)
      .toISOString()
      .slice(0, 10);
    const capacity: CapacityCyclesResponse = await handleCapacityCycles(
      ctx,
      new URL(
        `http://local/api/capacity-cycles?since=${periods.previousCapacity.from.slice(0, 10)}&until=${until}`,
      ),
      { account: scope.account },
    ).json();
    const entries = capacity.accounts.filter(
      (a) => a.provider === scope.provider,
    );
    const windows = entries.flatMap((a) =>
      a.windows
        .filter(
          (w) =>
            Date.parse(w.end) <= Date.parse(scope.asOf) &&
            Date.parse(w.reset) <= Date.parse(scope.asOf),
        )
        .map((w) => {
          const facts = w.plan
            ? resolvePlanFacts(
                ctx.plansCatalog,
                scope.provider,
                w.plan,
                w.start.slice(0, 10),
              )
            : null;
          const endFacts = w.plan
            ? resolvePlanFacts(
                ctx.plansCatalog,
                scope.provider,
                w.plan,
                new Date(Date.parse(w.end) - 1).toISOString().slice(0, 10),
              )
            : null;
          const quality = assessWindowQuality(w),
            shared = claudeCodeCapacityForWindow(w);
          let pp = w.observed_pp,
            apiUsd: number | null =
              w.usage.events > w.usage.unpriced_events
                ? (w.usage.api_normalized ?? w.usage.api_standard)
                : null;
          if (w.claude_capacity !== undefined) {
            pp = w.claude_capacity.sample?.observed_pp ?? w.observed_pp;
            const point = claudeCapacityPerPoint(
              w.claude_capacity,
              "api_standard",
            );
            apiUsd = point === null ? null : point * pp;
          } else if (shared !== undefined && !claudeShareNeverReported(w)) {
            pp = shared?.sample_meter?.observed_pp ?? pp;
            const amount = shared?.weekly_capacity_api_usd;
            apiUsd =
              amount?.absent === null && amount.value !== null
                ? (amount.value / 100) * pp
                : null;
          }
          const reasons: string[] = quality.reasons.filter(
            (r) => !["partial_prices", "share_never_reported"].includes(r),
          );
          if (
            w.cycle_end_basis === "plan_change" ||
            w.declared_plan_meter_mismatch
          )
            reasons.push("plan_change");
          if (Date.parse(w.reset) > Date.parse(scope.asOf))
            reasons.push("open_window");
          if (w.promotion?.status !== "configured")
            reasons.push("unknown_promotion_terms");
          if (w.promotion?.status === "configured" && w.promotion.factor !== 1)
            reasons.push("promotional_window");
          if (facts?.version_id !== endFacts?.version_id)
            reasons.push("price_change_inside_window");
          if (facts?.usd_per_month == null || facts.usd_per_month <= 0)
            reasons.push("missing_or_zero_price");
          const mix = w.models.map((m) => m.name).sort();
          const context = metricHash([
            scope.provider,
            w.plan,
            facts?.version_id,
            w.promotion?.status,
            w.promotion?.factor,
            w.promotion?.regime_ids,
            a.counter,
            mix,
          ]);
          return {
            id: w.id,
            start: w.start,
            end: w.end,
            plan: facts?.plan_id ?? null,
            price: facts?.usd_per_month ?? null,
            priceVersion: facts?.version_id ?? null,
            apiUsd,
            priceFrom: facts?.plan_id
              ? (() => {
                  const v = resolvePlanVersion(
                    ctx.plansCatalog,
                    scope.provider,
                    facts.plan_id!,
                    w.start.slice(0, 10),
                  );
                  return v.kind === "ok" ? v.version.from : null;
                })()
              : null,
            priceSource: facts?.plan_id
              ? (() => {
                  const v = resolvePlanVersion(
                    ctx.plansCatalog,
                    scope.provider,
                    facts.plan_id!,
                    w.start.slice(0, 10),
                  );
                  return v.kind === "ok" ? (v.version.source ?? null) : null;
                })()
              : null,
            modelMix: w.models.map((m) => ({
              model: m.name,
              tokens: m.tokens,
            })),
            observedPp: pp,
            lowerBound:
              w.claude_capacity?.capacity_api_usd.relation === "≥" ||
              shared?.weekly_capacity_api_usd.relation === "≥" ||
              w.usage.unpriced_events > 0,
            reasons,
            context,
          };
        }),
    );
    const read = (from: string, to: string) => {
      const range = {
        since: from.slice(0, 10),
        until: new Date(Date.parse(to) - 86400000).toISOString().slice(0, 10),
        classify,
      };
      const speed = readModeSpeedHours(
        ctx.sqlite,
        resolver,
        scope.provider,
        scope.account,
        range,
      );
      const ttft = readFirstTokenTimes(
        ctx.sqlite,
        resolver,
        scope.provider,
        scope.account,
        { ...range, grain: "hour" },
      );
      return { speed, ttft, models: modelSpeedSeries(speed.hours, "day") };
    };
    const current = read(periods.speed.from, periods.speed.until),
      previous = read(periods.previousSpeed.from, periods.previousSpeed.until);
    const selected = selectMetricSpeedCohort(current.models);
    const model = selected?.model ?? null,
      mode = selected?.speed ?? "unknown",
      effort = selected?.effort ?? null;
    const planIndex = planPeriodIndex(loadPeriods(ctx.sqlite, PLAN_PERIODS));
    const point = (
      periodRead: ReturnType<typeof read>,
      from: string,
      to: string,
    ): SpeedReportPeriod => {
      const s = periodRead.models.find(
        (m) =>
          m.model === model &&
          (m.speed ?? "unknown") === mode &&
          (m.effort ?? null) === effort,
      )?.total;
      const hist = [...periodRead.ttft.models]
        .filter(([key]) => {
          const e = periodRead.ttft.executions.get(key);
          return e?.model === model && e.speed === mode && e.effort === effort;
        })
        .flatMap(([, points]) => [...points.values()]);
      const ownHours = periodRead.speed.hours
        .filter(
          (h) => h.model === model && h.speed === mode && h.effort === effort,
        )
        .map((h) => h.hour);
      const ttftHours = [...periodRead.ttft.models]
        .filter(([key]) => {
          const execution = periodRead.ttft.executions.get(key);
          return (
            execution?.model === model &&
            execution.speed === mode &&
            execution.effort === effort
          );
        })
        .flatMap(([, points]) =>
          [...points.keys()].map((at) => Date.parse(at) / 3600000),
        );
      const contextFor = (hours: number[]) => {
        const contexts = hours.map((hour) => {
          const start = new Date(hour * 3600000).toISOString(),
            end = new Date((hour + 1) * 3600000 - 1).toISOString();
          const first = planIndex?.resolve(
              scope.provider,
              scope.account,
              start,
            ).value,
            last = planIndex?.resolve(scope.provider, scope.account, end).value;
          const boundary = planIndex
            ?.periodsOf(scope.provider, scope.account)
            .some((p) =>
              [p.from, p.until].some(
                (at) =>
                  at &&
                  Date.parse(at) > Date.parse(start) &&
                  Date.parse(at) <= Date.parse(end),
              ),
            );
          const facts = first
            ? resolvePlanFacts(ctx.plansCatalog, scope.provider, first, start)
            : null;
          const promotion = capacityPromotionForSpan(
            { account: scope.account, plan: first ?? null, start, end },
            ctx.plans,
            ctx.plansCatalog,
            scope.provider,
          );
          return first &&
            first === last &&
            !boundary &&
            facts?.plan_id &&
            promotion.status === "configured"
            ? metricHash([
                facts.plan_id,
                facts.version_id,
                promotion.factor,
                promotion.regime_ids,
                scope.account.endsWith("::business")
                  ? "business"
                  : "subscription",
              ])
            : `unknown:${from}`;
        });
        const distinct = [...new Set(contexts)];
        return distinct.length === 1
          ? distinct[0]!
          : `mixed_or_unknown:${from}`;
      };
      return {
        calls: s?.calls ?? 0,
        timedCalls: s?.timed_calls ?? 0,
        longCalls: s?.long_calls ?? 0,
        longOut: s?.long_out ?? 0,
        longMs: s?.long_ms ?? 0,
        firstToken: hist.length ? mergeFirstToken(hist) : emptyFirstToken(),
        context: contextFor(ownHours),
        ttftContext: contextFor(ttftHours),
      };
    };
    const funding = scope.account.endsWith("::business")
      ? "business"
      : "subscription";
    return {
      version: 1,
      methodVersion: METRIC_REPORT_METHOD,
      asOf: scope.asOf,
      cohort: {
        provider: scope.provider,
        model,
        mode,
        effort,
        plan: (() => {
          const last = current.speed.hours.at(-1);
          if (!last) return null;
          const at = new Date(last.hour * 3600000).toISOString(),
            plan = planIndex?.resolve(scope.provider, scope.account, at).value;
          return plan
            ? resolvePlanFacts(ctx.plansCatalog, scope.provider, plan, at)
                .plan_id
            : null;
        })(),
        funding,
        timing:
          scope.provider === "codex"
            ? "client-reported turn, may include reasoning"
            : "provider response duration; TTFT unsupported",
      },
      capacity: windows,
      speed: {
        current: point(current, periods.speed.from, periods.speed.until),
        previous: point(
          previous,
          periods.previousSpeed.from,
          periods.previousSpeed.until,
        ),
      },
      preparation: {
        capacity: entries.some((e) => !!e.preparing || !!e.stale || !!e.error),
        speed: current.speed.pending || previous.speed.pending,
        ttft: current.ttft.pending || previous.ttft.pending,
      },
      sourceWatermarks: {
        capacity:
          windows
            .map((w) => w.end)
            .filter((at) => at <= scope.asOf)
            .sort()
            .at(-1) ?? null,
        speed:
          current.speed.hours
            .map((h) => new Date(h.hour * 3600000).toISOString())
            .sort()
            .at(-1) ?? null,
        ttft:
          [...current.ttft.models.values()]
            .flatMap((m) => [...m.keys()])
            .sort()
            .at(-1) ?? null,
      },
      rateCardVersion: metricHash(ctx.rateCards),
    };
  });
}
export async function captureMetricReport(
  ctx: AppContext,
  scope: {
    account: string;
    provider: string;
    asOf: string;
    appCommit?: string;
    reason?: string;
    reconstruction?: boolean;
  },
) {
  if (!ctx.dbPath || ctx.dbPath === ":memory:")
    throw new Error("Reports need a resolved database location");
  return withMetricCaptureLock(ctx.dbPath, async () => {
    const { evidence, stamp } = await withReadSnapshotAsync(
      ctx.sqlite,
      async () => ({
        evidence: await collectMetricEvidence(ctx, scope),
        stamp: metricDependencyStamp(ctx, scope.asOf, scope),
      }),
    );
    const report = storeMetricReport(ctx.dbPath!, {
      scope: { account: scope.account, provider: scope.provider },
      evidence,
      appCommit: scope.appCommit ?? codeCommit(),
      reason: scope.reason,
      reconstruction: scope.reconstruction,
    });
    markMetricReportFreshness(ctx.dbPath!, report.reportId, stamp);
    return report;
  });
}

let commit: string | undefined;
function codeCommit(): string {
  if (commit) return commit;
  try {
    commit =
      process.env.TOKENATLAS_BUILD_COMMIT ??
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: path.resolve(import.meta.dir, "../.."),
        encoding: "utf8",
        windowsHide: true,
      }).trim();
  } catch {
    commit = "unavailable";
  }
  return commit;
}
let nextCheck = 0,
  subject = 0;
/** One account/day per minute on the existing background worker; no history scan or HTTP work. */
export async function advanceMetricReports(
  database: string,
  db: AppContext["sqlite"],
  config: CurrentConfig,
  rates: RateCard | null,
  now = Date.now(),
) {
  if (now < nextCheck || !rates || !historyAccessAllowed(database)) return;
  nextCheck = now + 60000;
  const scopes = config.subscriptions.filter(
    (s) => s.id && !s.id.endsWith("::business"),
  );
  if (!scopes.length) return;
  const s = scopes[subject++ % scopes.length]!,
    provider = s.vendor ?? "codex",
    today = new Date(Math.floor(now / 86400000) * 86400000).toISOString();
  const latest = latestMetricReportEntry(database, { account: s.id, provider });
  // Missing days after a restart are reconstructions; the first capture starts at today's boundary.
  const asOf =
    latest && latest.asOf < today
      ? new Date(
          Math.min(Date.parse(latest.asOf) + 86400000, Date.parse(today)),
        ).toISOString()
      : today;
  const ctx = capacityCycleProducerContext(
    db,
    rates,
    config,
    loadPlans(),
    loadPlansCatalog(),
  );
  ctx.dbPath = database;
  const checkpointFile = path.join(
      metricReportRoot(database),
      "automatic.json",
    ),
    key = JSON.stringify([s.id, provider]);
  interface AutomaticState {
    inputs: Record<string, string>;
    observations: Record<string, Record<string, number>>;
    configurations?: Record<string, string>;
    queue: Array<{ account: string; provider: string; asOf: string }>;
  }
  let state: AutomaticState = { inputs: {}, observations: {}, queue: [] };
  try {
    const loaded = JSON.parse(fs.readFileSync(checkpointFile, "utf8"));
    if (loaded.inputs && loaded.queue) state = loaded;
  } catch {}
  const revisions = db
    .query(
      "SELECT source,bucket,revision FROM analysis_source_revisions WHERE source IN ('capacity_cycle_results','response_time_hours','model_speed_hours','account_periods','metric_period_ranges') ORDER BY source,bucket",
    )
    .all() as Array<{ source: string; bucket: string; revision: number }>;
  const observed = Object.fromEntries(
    revisions.map((r) => [JSON.stringify([r.source, r.bucket]), r.revision]),
  );
  const prior = state.observations[key];
  if (prior) {
    const changed = revisions.filter(
      (r) => prior[JSON.stringify([r.source, r.bucket])] !== r.revision,
    );
    // Coarse clocks cannot identify historical dependencies. Only dated publications
    // enqueue source repairs; unknown-range recovery uses an explicit capture.
    const configuration = metricHash([
      config,
      ctx.plans,
      ctx.plansCatalog,
      rates,
    ]);
    const configurationChanged =
      !!state.configurations?.[key] &&
      state.configurations[key] !== configuration;
    const ranges = changed
      .filter((r) => r.source === "metric_period_ranges")
      .map(
        (r) => JSON.parse(r.bucket) as [string, string, number, number | null],
      );
    const days = changed.filter((r) => r.bucket !== "*").map((r) => r.bucket);
    for (const entry of metricPeriodEntries(database, {
      account: s.id,
      provider,
    })) {
      if (entry.asOf >= today) continue;
      const from = metricPeriods(entry.asOf).previousCapacity.from.slice(0, 10),
        until = entry.asOf.slice(0, 10);
      if (
        (configurationChanged ||
          ranges.some(
            ([p, a, start, stop]) =>
              p === provider &&
              a === s.id &&
              start < Date.parse(entry.asOf) &&
              (stop === null ||
                stop >
                  Date.parse(metricPeriods(entry.asOf).previousCapacity.from)),
          ) ||
          days.some((day) => day >= from && day < until)) &&
        !state.queue.some(
          (q) =>
            q.account === s.id &&
            q.provider === provider &&
            q.asOf === entry.asOf,
        )
      )
        state.queue.push({ account: s.id, provider, asOf: entry.asOf });
    }
  }
  state.observations[key] = observed;
  state.configurations ??= {};
  state.configurations[key] = metricHash([
    config,
    ctx.plans,
    ctx.plansCatalog,
    rates,
  ]);
  const saveState = () => {
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    const staged = checkpointFile + ".tmp";
    fs.writeFileSync(staged, JSON.stringify(state));
    fs.renameSync(staged, checkpointFile);
  };
  let target = asOf;
  const stamp = (end: string) =>
    metricHash([
      end,
      revisions.filter((r) =>
        metricRevisionTouches(r, end, { account: s.id, provider }),
      ),
      config,
      ctx.plans,
      ctx.plansCatalog,
      rates,
    ]);
  if (state.inputs[JSON.stringify([key, target])] === stamp(target)) {
    const pending = state.queue.find(
      (q) => q.account === s.id && q.provider === provider,
    );
    if (pending) target = pending.asOf;
    else {
      if (metricHash(prior ?? {}) !== metricHash(observed)) saveState();
      return;
    }
  }
  try {
    await captureMetricReport(ctx, {
      account: s.id,
      provider,
      asOf: target,
      reconstruction: target !== today || now - Date.parse(today) > 600000,
      reason: target < today ? "late_observations" : undefined,
    });
    state.inputs[JSON.stringify([key, target])] = stamp(target);
    state.queue = state.queue.filter(
      (q) =>
        !(q.account === s.id && q.provider === provider && q.asOf === target),
    );
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("preparing")))
      throw error;
  }
  saveState();
}
