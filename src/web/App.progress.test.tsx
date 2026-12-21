import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { bustApiMemo, type ApiCycle, type RosterAccount } from "./lib/api";
import { emptySeries } from "./lib/cycle";
import { chooseOption, findByAttribute, flushUntil, installTestDom } from "./lib/test-dom-harness";

function onboardingResponse() {
  return Response.json({ version: 1, required: false, legacy: true, confirmedAt: null,
    access: { localHistory: true, cloudHistory: true, accountLimits: true, prices: true },
    preferences: { experience: "full", subscriptionPanel: "auto", tourCompleted: true },
    background: { paused: false, pausing: false } });
}

test("Overview exposes persisted rebuild progress while account and report reads remain pending", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  const originalFetch = globalThis.fetch;
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: document.location });
  globalThis.innerWidth = 1920;
  globalThis.cancelAnimationFrame = () => {};
  bustApiMemo();
  globalThis.fetch = (async input => {
    if (String(input) === "/api/onboarding") return onboardingResponse();
    const pathname = new URL(String(input)).pathname;
    if (pathname === "/api/analysis/rebuild") return Response.json({ job: {
      generation: 42, scope: "all", range: null, state: "running", phase: "reports",
      completed: 17, total: 40, error: null,
    } });
    if (pathname === "/api/setup") return Response.json({ configured: true });
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  try {
    await act(async () => root.render(<App />));
    expect(dom.host.textContent).toContain("Overview");
    // The permanent status bar carries the rebuild; the view itself keeps its loading state.
    expect(dom.host.textContent).toContain("Data rebuild · 3/3 Reports");
    expect(dom.host.textContent).toContain("17 / 40 reports");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
    bustApiMemo(); dom.restore();
  }
});

test("indexed Codex history starts without waiting for roster and switching accounts exposes a scoped loader", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  const originalFetch = globalThis.fetch;
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: document.location });
  globalThis.innerWidth = 1920;
  globalThis.cancelAnimationFrame = () => {};
  const requested: string[] = [];
  bustApiMemo();
  globalThis.fetch = (async input => {
    if (String(input) === "/api/onboarding") return onboardingResponse();
    const url = new URL(String(input));
    if (url.pathname === "/api/analysis/rebuild") return Response.json({ job: null });
    if (url.pathname === "/api/setup") return Response.json({ configured: true });
    if (url.pathname === "/api/accounts") return Response.json({ subscriptions: [
      { id: "codex1", vendor: "codex", plan: "pro", has_gauge: true, homes: [] },
      { id: "codex2", vendor: "codex", plan: "plus", has_gauge: true, homes: [] },
      { id: "claude", vendor: "claude", plan: "pro", has_gauge: true, homes: [] },
    ] });
    if (url.pathname === "/api/usage-series") requested.push(url.searchParams.get("account")!);
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  try {
    await act(async () => root.render(<App />));
    expect(requested).toEqual(["codex1"]);
    expect(dom.host.textContent).toContain("Loading subscription history and charts");
    // The loader starts quiet (no elapsed time yet) but is exposed as busy with an indeterminate progress bar.
    expect(dom.host.textContent).not.toContain("Elapsed");
    expect(findByAttribute(dom.host, "aria-label", "Loading subscription history and charts")?.getAttribute("role")).toBe("progressbar");
    // The subscription picker opens a listbox; picking an option switches the subscription.
    const pick = (value: string) => chooseOption(findByAttribute(dom.host, "aria-label", "Subscription")!, value);
    await pick("codex2");
    expect(requested).toEqual(["codex1", "codex2"]);
    expect(dom.host.textContent).toContain("Loading subscription history and charts");
    await pick("claude");
    expect(requested).toEqual(["codex1", "codex2"]);
    expect(dom.host.textContent).toContain("Loading subscription details");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    if (location) Object.defineProperty(globalThis, "location", location);
    else Reflect.deleteProperty(globalThis, "location");
    bustApiMemo(); dom.restore();
  }
});

test("Codex Free can switch from its live 30-day window to its complete weekly history and back", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "location", { configurable: true, value: document.location });
  globalThis.innerWidth = 1920;
  const now = Date.now();
  const day = 86_400_000;
  const reset = new Date(now + 29 * day).toISOString();
  const account: RosterAccount = {
    id: "codex1", vendor: "codex", plan: "free", label: "Free account",
    capabilities: { hasGaugeSeries: true, hasTokenDetail: true, hasCalibration: false,
      hasSecondWindow: false, reportsSide: "used", unit: "token" },
    has_gauge: true, active: true, vendor_account: null, vendor_account_source: null,
    first_seen: null, last_seen: null, cycle_count: 0, probe: null, live_other: [],
    live: { account: "codex1", limit_id: "codex", limit_name: null, plan_type: "free",
      slot: "primary", window_minutes: 43200, used_percent: 8, resets_at: null, resets_at_iso: reset,
      rate_limit_reached: false, reset_credits: 0, ts: new Date(now).toISOString(), age_minutes: 0, machine: null },
    basis: "gauge", note: null, gauge_age_hours: 0, empty_reason: null, cycles: [],
    shadow: null, claude: null, gemini: null, grok: null, glm: null,
  };
  const weekly = Array.from({ length: 81 }, (_, i): ApiCycle => {
    const start = new Date(now - (82 - i) * 7 * day).toISOString();
    const end = new Date(now - (81 - i) * 7 * day).toISOString();
    return {
      index: i, label: start.slice(0, 10), anchor: Date.parse(end) / 1000, resets_at_iso: end,
      window_start_iso: start, start_ts: start, end_ts: end, work_from_ts: start, work_to_ts: end,
      is_active: false, shadow: false, status: "closed", sample_count: 2, lag_fraction: 0, distinct_steps: 1,
      first_percent: 0, peak_percent: 25, end_percent: 25, hit_100: false, window_hours: 168, elapsed_hours: 168,
      observed_hours: 168, remaining_hours: null, pace_percent_per_day: 25 / 7, projected_end_percent: null, eta_100_iso: null,
      calls: 0, usd: 0, usd_per_percent: null, usd_at_100_percent: null,
      tokens: { in: 0, cached_in: 0, cache_write: 0, out: 0, reasoning: 0, total: 0 },
      top_model: null, source_models: [], model_usage: [], surface_usage: [], plan_types: [], limit_names: [],
      delta_peak_percent: null, delta_usd: null, delta_calls: null, pct_of_prev_peak: null, pct_of_prev_usd: null,
    };
  });
  const requests: URL[] = [];
  bustApiMemo();
  globalThis.fetch = (async input => {
    if (String(input) === "/api/onboarding") return onboardingResponse();
    const url = new URL(String(input));
    if (url.pathname === "/api/analysis/rebuild") return Response.json({ job: null });
    if (url.pathname === "/api/setup") return Response.json({ configured: true });
    if (url.pathname === "/api/projects") return Response.json({ projects: [] });
    if (url.pathname === "/api/accounts") return Response.json({ subscriptions: [
      { id: account.id, vendor: "codex", plan: "free", has_gauge: true, homes: [] },
    ] });
    if (url.pathname === "/api/roster") return Response.json({ window_minutes: 10080, count: 1, accounts: [account] });
    if (url.pathname === "/api/usage-series") {
      requests.push(url);
      const minutes = Number(url.searchParams.get("window"));
      return Response.json(emptySeries(account.id, minutes, minutes === 10080 ? weekly : []));
    }
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  const rail = () => findByAttribute(dom.host, "class", "window-rail");
  const caption = () => {
    const panel = rail();
    return panel && findByAttribute(panel, "class", "rail-caption")?.textContent;
  };
  const count = () => {
    const panel = rail();
    return panel && findByAttribute(panel, "class", "rail-list")?.children.length;
  };
  const chooseCounter = (value: string) => chooseOption(findByAttribute(dom.host, "aria-label", "Counter")!, value);
  try {
    await act(async () => root.render(<App />));
    await flushUntil(() => caption() === "30-day windows");
    expect(count()).toBe(1);

    await chooseCounter("10080");
    await flushUntil(() => caption() === "Weekly windows");
    expect(count()).toBe(81);
    const weeklyRequest = requests.findLast(url => url.searchParams.get("window") === "10080")!;
    expect(weeklyRequest.searchParams.get("account")).toBe(account.id);
    expect(weeklyRequest.searchParams.has("since")).toBe(false);
    expect(weeklyRequest.searchParams.has("until")).toBe(false);

    await chooseCounter("43200");
    await flushUntil(() => caption() === "30-day windows");
    expect(count()).toBe(1);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    bustApiMemo();
    dom.restore();
  }
}, 20_000);
