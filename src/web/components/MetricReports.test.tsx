import { expect, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { MetricReport, MetricResult } from "../../shared/metric-report";
import { metricPeriods } from "../../shared/metric-report";
import { metricReportsApi } from "../lib/api/metric-reports";
import { setLanguage } from "../lib/i18n";
import { findByText, flushUntil, installTestDom, invoke, type TestNode } from "../lib/test-dom-harness";
import { MetricReportSummary } from "./MetricReports";
import { bustApiMemo, refreshApiData } from "../lib/api";

const scope = { account: "fixture", provider: "codex", label: "Fixture subscription" };
function metric(name: "capacity" | "throughput" | "ttft", value: number | null): MetricResult {
  return { metric: name, unit: name === "capacity" ? "api_usd_per_plan_usd" : name === "throughput" ? "tok/s" : "seconds",
    cohort: { provider: "codex", model: "most-used-model", mode: "standard", effort: "high", plan: "pro", funding: "subscription", timing: "client-turn" },
    basis: "dated measurement", value, previous: 20, change: 25, p90: name === "ttft" ? 3 : null,
    counts: { current: name === "capacity" ? 3 : 50, previous: 40, accounts: 1 }, coverage: { current: 0.9, previous: 0.8 },
    quality: value == null ? "missing" : "ready", preparation: "ready", comparable: value != null, reasons: value == null ? ["No verified source"] : [],
    priceBasis: "20 USD · dated monthly price", rateCardVersion: "fixture" };
}
function report(id = "original", revision = 1): MetricReport {
  return { schemaVersion: 1, methodVersion: "metrics-1", datasetId: "fixture-dataset", reportId: id, revision,
    supersedes: revision > 1 ? "original" : null, correctionReason: revision > 1 ? "Late observations" : null,
    changedMetrics: revision > 1 ? ["throughput"] : [], reportAsOf: "2026-10-31T00:00:00.000Z", generatedAt: "2026-10-31T08:00:00.000Z",
    reconstruction: false, periods: metricPeriods("2026-10-31T00:00:00.000Z"), sourceRevision: "source", sourceWatermarks: { capacity: null, speed: null, ttft: null },
    metrics: [metric("capacity", 4), metric("throughput", revision > 1 ? 60 : 50), metric("ttft", 0)],
    appCommit: "fixture", evidenceHash: "abcdef0123456789", contentHash: `content-${id}` };
}
const nodes = (node: TestNode): TestNode[] => [node, ...node.children.flatMap(nodes)];

test("the three facts retain prepared units, named cohort, separate TTFT and real navigation", async () => {
  setLanguage("en");
  const dom = installTestDom(), root = createRoot(dom.host as unknown as Element);
  const latest = spyOn(metricReportsApi, "latest").mockResolvedValue({ report: report(), preparation: "ready" });
  let capacity = 0, speed = 0;
  try {
    await act(async () => root.render(<MetricReportSummary scopes={[scope]} paused={false} onCapacity={() => capacity++} onSpeed={() => speed++} />));
    await flushUntil(() => dom.host.textContent.includes("50.0 tok/s"));
    expect(dom.host.textContent).toContain("≈ 4.00×");
    expect(dom.host.textContent).toContain("API-eq per $1");
    expect(dom.host.textContent).toContain("most-used-model · standard · high");
    expect(dom.host.textContent).toContain("First token: 0.0 s");
    expect(dom.host.textContent).toContain("+25.0%");
    expect(nodes(dom.host).filter(node => node.attributes["data-fact"]?.startsWith("metric-"))).toHaveLength(3);
    await invoke(findByText(dom.host, "BUTTON", "Capacity for price ›")!, "onClick");
    await invoke(findByText(dom.host, "BUTTON", "Speed ›")!, "onClick");
    expect([capacity, speed]).toEqual([1, 1]);
    expect(latest.mock.calls[0]![0].account).toBe("fixture");
  } finally { await act(async () => root.unmount()); latest.mockRestore(); dom.restore(); }
});

test("history opens frozen originals and corrections through read-only detail calls", async () => {
  setLanguage("en");
  const dom = installTestDom(), root = createRoot(dom.host as unknown as Element);
  const original = { ...report(), changedMetrics: ["capacity", "throughput", "ttft"] as MetricReport["changedMetrics"] };
  const correction = report("correction", 2), originalBytes = JSON.stringify(original);
  const latest = spyOn(metricReportsApi, "latest").mockResolvedValue({ report: original, preparation: "ready" });
  const history = spyOn(metricReportsApi, "history").mockResolvedValue({ reports: [original, correction], latest: "original", publications: [] });
  const read = spyOn(metricReportsApi, "report").mockImplementation(async (_scope, id) => ({ report: id === "original" ? original : correction, preparation: "ready" }));
  try {
    await act(async () => root.render(<MetricReportSummary scopes={[scope]} paused onCapacity={() => {}} onSpeed={() => {}} />));
    await flushUntil(() => dom.host.textContent.includes("50.0 tok/s"));
    await invoke(findByText(dom.host, "BUTTON", "Report history")!, "onClick");
    await flushUntil(() => dom.host.textContent.includes("content-orig"));
    expect(dom.host.textContent).toContain("Background work paused");
    expect(dom.host.textContent).toContain("Prepared then");
    expect(dom.host.textContent).not.toContain("Published then");
    const originalEvidence = nodes(dom.host).find(node => node.tagName === "SECTION" && node.children.some(child => child.tagName === "H3" && child.textContent === "Edition and evidence"));
    expect(originalEvidence?.textContent).not.toContain("→");
    await invoke(findByText(dom.host, "BUTTON", "Latest correction of this period")!, "onClick");
    await flushUntil(() => dom.host.textContent.includes("Late observations"));
    expect(read.mock.calls.map(call => call[1])).toContain("correction");
    expect(dom.host.textContent).toContain("50.0 tok/s → 60.0 tok/s");
    await invoke(findByText(dom.host, "BUTTON", "Prepared then")!, "onClick");
    await flushUntil(() => dom.host.textContent.includes("content-orig"));
    expect(JSON.stringify(original)).toBe(originalBytes);
    const json = nodes(dom.host).find(node => node.tagName === "A" && node.textContent.includes("Immutable report JSON"));
    expect(json?.attributes.href).toContain("reportId=original");
  } finally { await act(async () => root.unmount()); latest.mockRestore(); history.mockRestore(); read.mockRestore(); dom.restore(); }
});

test("a published prepared result replaces the initial preparing state through the shared API refresh event", async () => {
  setLanguage("en"); bustApiMemo();
  const dom = installTestDom(), root = createRoot(dom.host as unknown as Element);
  Object.defineProperty(window, "location", { configurable: true, value: { origin: "http://fixture.local" } });
  let ready = false, reads = 0;
  const fetcher = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: unknown) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe("/api/metric-report");
    expect(url.searchParams.get("account")).toBe(scope.account);
    reads++;
    return Response.json({ report: ready ? report() : null, preparation: ready ? "ready" : "preparing" });
  }, { preconnect() {} }) as typeof fetch);
  try {
    await act(async () => root.render(<MetricReportSummary scopes={[scope]} paused={false} onCapacity={() => {}} onSpeed={() => {}} />));
    await flushUntil(() => dom.host.textContent.includes("Preparing measurements"));
    expect(reads).toBe(1);
    ready = true;
    // Direct metric routes are deliberately absent from the server's unchanged list.
    await act(async () => refreshApiData({ unchanged: [] }));
    await flushUntil(() => dom.host.textContent.includes("50.0 tok/s"));
    expect(reads).toBe(2);
    expect(dom.host.textContent).not.toContain("Preparing measurements");
  } finally { await act(async () => root.unmount()); fetcher.mockRestore(); bustApiMemo(); dom.restore(); }
});

test("loading, preparing, partial, missing and failed reads remain distinct", async () => {
  setLanguage("en");
  const dom = installTestDom(), root = createRoot(dom.host as unknown as Element);
  let resolve!: (value: { report: MetricReport | null; preparation: "preparing" | "ready" }) => void;
  const latest = spyOn(metricReportsApi, "latest").mockImplementation(() => new Promise(done => { resolve = done; }));
  const render = (account: string) => root.render(<MetricReportSummary key={account} scopes={[{ ...scope, account }]} paused={false} onCapacity={() => {}} onSpeed={() => {}} />);
  try {
    await act(async () => render("pending"));
    expect(dom.host.textContent).toContain("Loading saved measurements");
    await act(async () => resolve({ report: null, preparation: "preparing" }));
    await flushUntil(() => dom.host.textContent.includes("Preparing measurements"));
    const partial = report(); partial.metrics[0] = { ...partial.metrics[0]!, quality: "lower_bound", comparable: false };
    partial.metrics[1] = { ...partial.metrics[1]!, quality: "preliminary", comparable: false };
    partial.metrics[2] = { ...partial.metrics[2]!, value: null, quality: "missing", comparable: false };
    latest.mockResolvedValue({ report: partial, preparation: "preparing" });
    await act(async () => render("partial"));
    await flushUntil(() => dom.host.textContent.includes("≥ 4.00×"));
    expect(dom.host.textContent).toContain("No measurement");
    expect(dom.host.textContent).toContain("Preliminary");
    expect(dom.host.textContent).toContain("Updating · showing the last saved report");
    expect(dom.host.textContent).toContain("Not comparable");
    latest.mockRejectedValue(new Error("Saved report unavailable"));
    await act(async () => render("failed"));
    await flushUntil(() => dom.host.textContent.includes("Saved report unavailable"));
    expect(dom.host.textContent).toContain("Retry");
    latest.mockResolvedValue({ report: null, preparation: "ready" });
    await act(async () => render("empty"));
    await flushUntil(() => dom.host.textContent.includes("No saved report yet"));
  } finally { await act(async () => root.unmount()); latest.mockRestore(); dom.restore(); }
});
