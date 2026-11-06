import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { COMPARISON_ROOT, startOnboardingComparison } from "./onboarding-preview";

let comparison: Awaited<ReturnType<typeof startOnboardingComparison>>;
let assets: string;
beforeAll(async () => {
  fs.mkdirSync(COMPARISON_ROOT, { recursive: true });
  assets = fs.mkdtempSync(path.join(COMPARISON_ROOT, "metrics-test-"));
  fs.writeFileSync(path.join(assets, "index.html"), "<html><head></head><body>Compiled app fixture</body></html>");
  comparison = await startOnboardingComparison({ candidate: assets, main: assets, ready: true, metrics: true });
}, 120_000);
afterAll(async () => {
  await comparison?.close();
  if (assets && path.dirname(assets) === COMPARISON_ROOT && path.basename(assets).startsWith("metrics-test-")) fs.rmSync(assets, { recursive: true, force: true });
});

test("canonical fixture reports are identical in app API and the website handoff", async () => {
  const scope = "?account=codex1&provider=codex";
  const response = await fetch(comparison.candidate + "/api/metric-report" + scope);
  expect(response.status).toBe(200);
  const { report } = await response.json();
  expect(report).not.toBeNull();
  expect(report.metrics.map((metric: { metric: string }) => metric.metric)).toEqual(["capacity", "throughput", "ttft"]);
  expect(report.metrics.map((metric: { metric: string; value: number | null; reasons: string[] }) => ({ metric: metric.metric, value: metric.value, reasons: metric.reasons })))
    .toEqual(["capacity", "throughput", "ttft"].map(metric => ({ metric, value: expect.any(Number), reasons: expect.any(Array) })));
  expect(report.metrics[0].counts.current).toBeGreaterThanOrEqual(3);
  expect(report.metrics[1].value).toBe(100);
  expect(report.metrics[2].value).toBe(0.8);
  const pkg = JSON.parse(fs.readFileSync(comparison.metricPackage!, "utf8"));
  expect(pkg.reports.find((entry: { reportId: string }) => entry.reportId === pkg.latest)).toEqual(report);
  expect(pkg.publications).toEqual([]);
  expect(JSON.stringify(pkg)).not.toContain("alpha@example.test");
  expect(JSON.stringify(pkg)).not.toContain(comparison.runtime);
  expect(pkg.reports.length).toBeGreaterThan(40);
  expect(pkg.reports.some((entry: { reportAsOf: string }) => entry.reportAsOf < "2026-10-01")).toBe(true);
  expect(pkg.reports.some((entry: { reportAsOf: string }) => entry.reportAsOf.startsWith("2026-10-18"))).toBe(false);
  const corrected = pkg.reports.find((entry: { supersedes: string | null }) => entry.supersedes);
  expect(corrected).toBeDefined();
  expect(corrected.reportAsOf).toBe("2026-10-30T00:00:00.000Z");
  expect(report.reportAsOf).toBe("2026-10-31T00:00:00.000Z");
  const original = await (await fetch(comparison.candidate + "/api/metric-report" + scope + "&reportId=" + corrected.supersedes)).json();
  expect(original.report.reportId).toBe(corrected.supersedes);
  expect(original.report.contentHash).not.toBe(corrected.contentHash);
  expect((await fetch(comparison.candidate + "/api/metric-report?account=codex2&provider=codex&reportId=" + report.reportId)).status).toBe(404);
});

test("both app builds use the same prepared usage with no providers or report write API", async () => {
  const route = "/api/accounts";
  expect(await (await fetch(comparison.main + route)).json()).toEqual(await (await fetch(comparison.candidate + route)).json());
  const info = await (await fetch(comparison.candidate + "/__preview/info")).json();
  expect(info.counts.events).toBeGreaterThan(900);
  expect(info.backgroundWorkers).toBe(0);
  for (const base of [comparison.main, comparison.candidate]) {
    const candidates = await fetch(base + "/api/allowance-summary?candidates=1");
    expect(candidates.status).toBe(200);
    expect((await candidates.json()).candidates.map((entry: { account: string }) => entry.account).sort()).toEqual(["codex1", "codex2"]);
    const summary = await fetch(base + "/api/allowance-summary?a=codex1&since=2026-08-01&until=2026-10-31&unit=api_standard");
    expect(summary.status).toBe(200);
    const side = (await summary.json()).sides[0];
    expect(side.account).toBe("codex1");
    expect(side.summary).not.toBeNull();
    expect(side.state).not.toBe("error");
  }
  expect((await fetch(comparison.candidate + "/api/metric-reports", {
    method: "POST", headers: { Origin: comparison.candidate, "Content-Type": "application/json" }, body: "{}",
  })).status).toBe(405);
});
