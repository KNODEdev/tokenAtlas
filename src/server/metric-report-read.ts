import { metricReportPreparing } from "./metric-report-freshness";
import type { AppContext } from "./app-context-types";
import {
  listMetricReports,
  readMetricReport,
  metricPeriodEntries,
} from "./metric-report-store";
export function handleMetricReports(ctx: AppContext, url: URL): Response {
  if (!ctx.dbPath || ctx.dbPath === ":memory:")
    return Response.json(
      url.pathname === "/api/metric-reports"
        ? { reports: [], latest: null, publications: [] }
        : { report: null, preparation: "preparing" },
    );
  const account = url.searchParams.get("account") ?? undefined,
    provider = url.searchParams.get("provider") ?? undefined;
  if (!account || ["all", "__all__"].includes(account))
    return Response.json(
      url.pathname === "/api/metric-reports"
        ? { reports: [], latest: null, publications: [] }
        : { report: null, preparation: "preparing", reason: "select_account" },
    );
  if (url.pathname === "/api/metric-reports")
    return Response.json(listMetricReports(ctx.dbPath, { account, provider }));
  const entries = metricPeriodEntries(ctx.dbPath, { account, provider }),
    requested = url.searchParams.get("reportId"),
    entry = requested
      ? entries.find((e) => e.reportId === requested)
      : entries[0];
  if (requested && !entry)
    return Response.json({ error: "Unknown scoped report" }, { status: 404 });
  const report = entry ? readMetricReport(ctx.dbPath, entry.reportId) : null;
  return Response.json({
    report,
    preparation:
      report &&
      (requested ||
        !metricReportPreparing(ctx, report.reportId, report.reportAsOf, {
          account,
          provider,
        }))
        ? "ready"
        : "preparing",
  });
}
