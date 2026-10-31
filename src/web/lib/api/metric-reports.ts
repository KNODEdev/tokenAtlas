import type { MetricPublication, MetricReportList, MetricReportResponse } from "../../../shared/metric-report";
import { get } from "./transport";

export const metricReportsApi = {
  latest: (scope: { account: string; provider: string }, signal?: AbortSignal) =>
    get<MetricReportResponse>("/api/metric-report", { account: scope.account, provider: scope.provider }, signal),
  history: (scope: { account: string; provider: string }, signal?: AbortSignal) =>
    get<MetricReportList & { publications?: MetricPublication[] }>("/api/metric-reports", { account: scope.account, provider: scope.provider }, signal),
  report: (scope: { account: string; provider: string }, reportId: string, signal?: AbortSignal) =>
    get<MetricReportResponse>("/api/metric-report", { account: scope.account, provider: scope.provider, reportId }, signal),
};
