import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, spyOn, test } from "bun:test";
import { api } from "./api";
import { useAsync } from "./useAsync";
import { useRollingOverviewRange } from "./use-rolling-overview-range";
import { flushUntil, installTestDom } from "./test-dom-harness";

const start = Date.parse("2026-10-31T12:00:00.000Z");
const historical = { from: new Date(start - 300 * 60_000).toISOString(), until: new Date(start).toISOString() };

function SavedUsage({ live }: { live: boolean }) {
  const rolling = useRollingOverviewRange(live, 300);
  const range = rolling ?? historical;
  const state = useAsync(signal => api.windowProjects({ account: "fixture", ...range }, signal), [range.from, range.until]);
  return <p>{state.data?.projects[0]?.tokens ?? "loading"}</p>;
}

test("rolling All reads include newly saved usage after a bounded clock tick; closed scopes keep their dates", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  const clock = spyOn(Date, "now").mockReturnValue(start);
  const ticks: Array<() => void> = [], delays: number[] = [];
  const interval = spyOn(globalThis, "setInterval").mockImplementation(((callback: () => void, delay: number) => {
    ticks.push(callback); delays.push(delay); return 1;
  }) as typeof setInterval);
  const clear = spyOn(globalThis, "clearInterval").mockImplementation(() => {});
  const saved = [{ ts: start - 1_000, tokens: 100 }];
  const reads: Array<{ from: string; until: string }> = [];
  const reader = spyOn(api, "windowProjects").mockImplementation(async ({ account, from, until }) => {
    reads.push({ from, until });
    const tokens = saved.filter(event => event.ts >= Date.parse(from) && event.ts < Date.parse(until)).reduce((sum, event) => sum + event.tokens, 0);
    return { account, from, until, provider: "codex", projects: [{ project_id: "fixture", name: "Fixture", tokens, calls: 1,
      api_usd: null, unpriced_calls: 1, invalid_calls: 0, approximate_calls: 0, unknown_mode_tokens: 0, models: [], hours: [] }] };
  });
  try {
    await act(async () => root.render(<SavedUsage live />));
    await flushUntil(() => dom.host.textContent === "100");
    expect(delays[0]).toBeGreaterThan(0); expect(delays[0]).toBeLessThanOrEqual(60_000);
    saved.push({ ts: start + 30_000, tokens: 50 });
    clock.mockReturnValue(start + 60_000);
    await act(async () => ticks[0]!());
    await flushUntil(() => dom.host.textContent === "150");
    expect(reads.at(-1)?.until).toBe("2026-10-31T12:01:00.000Z");
    expect(Date.parse(reads.at(-1)!.until) - Date.parse(reads.at(-1)!.from)).toBe(300 * 60_000);

    await act(async () => root.render(<SavedUsage live={false} />));
    await flushUntil(() => dom.host.textContent === "100");
    expect(reads.at(-1)).toEqual(historical);
    const historicalReadCount = reads.length;
    clock.mockReturnValue(start + 120 * 60_000);
    await act(async () => ticks[0]!());
    expect(reads.length).toBe(historicalReadCount); expect(dom.host.textContent).toBe("100");
    expect(clear).toHaveBeenCalled();

    saved.push({ ts: start + 90 * 60_000, tokens: 25 });
    clock.mockReturnValue(start + 121 * 60_000);
    await act(async () => root.render(<SavedUsage live />));
    await flushUntil(() => dom.host.textContent === "175");
    expect(reads.at(-1)?.until).toBe("2026-10-31T14:01:00.000Z");
  } finally {
    await act(async () => root.unmount()); reader.mockRestore(); interval.mockRestore(); clear.mockRestore(); clock.mockRestore(); dom.restore();
  }
});
