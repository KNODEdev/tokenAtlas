import fs from "node:fs";
import path from "node:path";
import type { AppContext } from "./app-context-types";
import { metricPeriods } from "../shared/metric-report";
import { metricHash, metricReportRoot } from "./metric-report-store";
export interface MetricDependencyRevision {
  source: string;
  bucket: string;
  revision: number;
}
export function metricRevisionTouches(
  row: MetricDependencyRevision,
  asOf: string,
  scope?: { account: string; provider?: string },
): boolean {
  const from = metricPeriods(asOf).previousCapacity.from;
  if (row.source === "metric_period_ranges") {
    const [provider, account, start, stop] = JSON.parse(row.bucket) as [
      string,
      string,
      number,
      number | null,
    ];
    return (
      !!scope &&
      account === scope.account &&
      (!scope.provider || provider === scope.provider) &&
      start < Date.parse(asOf) &&
      (stop === null || stop > Date.parse(from))
    );
  }
  return (
    row.bucket !== "*" &&
    row.bucket >= from.slice(0, 10) &&
    row.bucket < asOf.slice(0, 10)
  );
}
export function metricDependencyStamp(
  ctx: AppContext,
  asOf: string,
  scope?: { account: string; provider?: string },
): string {
  const since = metricPeriods(asOf).previousCapacity.from.slice(0, 10);
  const rows = ctx.sqlite
    .query(
      "SELECT source,bucket,revision FROM analysis_source_revisions WHERE source IN ('capacity_cycle_results','response_time_hours','model_speed_hours','account_periods','metric_period_ranges') AND (source='metric_period_ranges' OR (bucket>=? AND bucket<?)) ORDER BY source,bucket",
    )
    .all(since, asOf.slice(0, 10)) as MetricDependencyRevision[];
  return metricHash([
    rows.filter((row) => metricRevisionTouches(row, asOf, scope)),
    ctx.accounts,
    ctx.plans,
    ctx.plansCatalog,
    ctx.rateCards,
  ]);
}
export function metricReportPreparing(
  ctx: AppContext,
  reportId: string,
  asOf: string,
  scope?: { account: string; provider?: string },
): boolean {
  if (!ctx.dbPath) return true;
  try {
    if (scope?.provider) {
      if (
        ctx.sqlite
          .query("SELECT 1 FROM model_speed_queue WHERE provider=? LIMIT 1")
          .get(scope.provider) ||
        ctx.sqlite
          .query("SELECT 1 FROM response_time_queue WHERE provider=? LIMIT 1")
          .get(scope.provider) ||
        ctx.sqlite
          .query(
            "SELECT 1 FROM capacity_cycle_result_dirty WHERE provider IN (?, '*') AND account IN (?, '*') LIMIT 1",
          )
          .get(scope.provider, scope.account)
      )
        return true;
    }
    const marker = JSON.parse(
      fs.readFileSync(
        path.join(
          metricReportRoot(ctx.dbPath),
          "freshness",
          `${reportId}.json`,
        ),
        "utf8",
      ),
    );
    return marker.stamp !== metricDependencyStamp(ctx, asOf, scope);
  } catch {
    return true;
  }
}
