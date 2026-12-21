import { expect, spyOn, test } from "bun:test";
import { bustApiMemo } from "./transport";
import { metricReportsApi } from "./metric-reports";

test("metric latest, history and immutable details are scoped read-only requests", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "http://fixture.local" } } });
  bustApiMemo();
  const requests: URL[] = [];
  const fetcher = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: unknown, init?: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    requests.push(new URL(String(url)));
    return Response.json({ report: null, preparation: "preparing", reports: [], latest: null });
  }, { preconnect() {} }) as typeof fetch);
  try {
    const scope = { account: "a+b::pro", provider: "codex", label: "Private display label" };
    await metricReportsApi.latest(scope);
    await metricReportsApi.history(scope);
    await metricReportsApi.report(scope, "frozen/a+b");
    expect(requests.map(url => url.pathname)).toEqual(["/api/metric-report", "/api/metric-reports", "/api/metric-report"]);
    for (const url of requests) {
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ account: scope.account, provider: scope.provider });
      expect(url.searchParams.has("label")).toBe(false);
    }
    expect(requests[2]!.searchParams.get("reportId")).toBe("frozen/a+b");
  } finally {
    fetcher.mockRestore(); bustApiMemo();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete (globalThis as { window?: unknown }).window;
  }
});
