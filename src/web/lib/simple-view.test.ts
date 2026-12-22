import { describe, expect, test } from "bun:test";
import type { AllowanceRatio, AllowanceStats } from "../../shared/allowance-summary";
import type { GlobalUsageRow } from "../../shared/global-usage";
import type { RosterCard } from "./roster";
import { inSimpleMenu, NAVIGATION, simplePageOf, simpleScreenOf } from "./screens";
import { allowanceChange, cardTitles, closedWindowEnd, defaultCard, headlineWindows, limitOutlook, nearLimits, simpleAccount, splitSilent, usageChange, valueVerdict } from "./simple-view";
import type { RailWindow } from "./windows";

const HOUR = 3_600_000, NOW = Date.parse("2026-12-22T12:00:00Z");
const iso = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
/** A weekly meter half way through its window, read ten minutes ago. */
const card = (over: Partial<RosterCard> = {}) => ({ id: "claude1", vendor: "claude", group: "claude", plan: "max-20x", active: true, spent: false,
  percentMeasured: true, usedPercent: 40, elapsedPercent: 50, remainingHours: 84, resetIso: iso(84), readAt: iso(-1 / 6),
  projectedEndPercent: null, paceRatio: null, second: null, claude: null, model: null, vendorAccount: null, ...over }) as unknown as RosterCard;
const window = (over: Partial<RailWindow> = {}) => ({ key: "w", label: "", dateLabel: "", source: "probe", isCurrent: false, usedPercent: 60, percentBasis: "measured",
  elapsedPercent: 100, ppAhead: null, windowHours: 168, startIso: iso(-336), resetIso: iso(-168), shape: null, tokensTotal: null, usd: null, note: null, scope: null, sublimits: [], ...over }) as RailWindow;

describe("limit outlook", () => {
  test("reads the pace against the reset: enough, just enough, will run out", () => {
    expect(limitOutlook(card({ projectedEndPercent: 80 }), NOW)).toMatchObject({ verdict: "enough", projected: 80, exhaustionIso: null, pending: null });
    expect(limitOutlook(card({ projectedEndPercent: 90 }), NOW).verdict).toBe("tight");
    expect(limitOutlook(card({ usedPercent: 60, projectedEndPercent: 120 }), NOW).verdict).toBe("short");
    // 60% now and 120% at the reset: the meter is full two thirds of the way there.
    const end = Date.parse(limitOutlook(card({ usedPercent: 60, projectedEndPercent: 120, readAt: iso(0) }), NOW).exhaustionIso!);
    expect((end - NOW) / HOUR).toBeCloseTo(56, 5);
  });
  test("a full meter is used up however old its reading is", () => {
    expect(limitOutlook(card({ usedPercent: 100, readAt: iso(-40) }), NOW)).toMatchObject({ verdict: "out", pending: null });
    expect(limitOutlook(card({ spent: true }), NOW).verdict).toBe("out");
  });
  test("says why there is no forecast instead of guessing one", () => {
    expect(limitOutlook(card({ usedPercent: null }), NOW)).toMatchObject({ used: null, verdict: null, pending: "none" });
    expect(limitOutlook(card({ projectedEndPercent: 80, readAt: iso(-30) }), NOW)).toMatchObject({ verdict: null, projected: null, pending: "stale" });
    expect(limitOutlook(card({ usedPercent: 2, projectedEndPercent: 80 }), NOW).pending).toBe("early");
    expect(limitOutlook(card({ resetIso: iso(-1) }), NOW).pending).toBe("reset");
  });
  test("marks a percent computed from traffic", () => {
    expect(limitOutlook(card({ percentMeasured: false, readAt: null, projectedEndPercent: 50 }), NOW).estimated).toBe(true);
  });
  test("a second limit close to its end is named, one with room is not", () => {
    const second = (usedPercent: number) => card({ second: { label: "5 h", usedPercent } as RosterCard["second"] });
    expect(nearLimits(second(95))).toEqual([{ label: "5 h", used: 95 }]);
    expect(nearLimits(second(60))).toEqual([]);
  });
});

test("the page opens on the subscription that runs out first and keeps the reader's own choice", () => {
  const cards = [card({ id: "a", projectedEndPercent: 50 }), card({ id: "b", projectedEndPercent: 130 }), card({ id: "c", usedPercent: null })];
  expect(defaultCard(cards, NOW)?.id).toBe("b");
  expect(simpleAccount("a", cards, NOW)).toBe("a");
  expect(simpleAccount("__all__", cards, NOW)).toBe("b");
  expect(simpleAccount("kept", [], NOW)).toBe("kept");
});

test("several subscriptions without a reading share one card, a single or a selected one keeps its own", () => {
  const cards = [card({ id: "a" }), card({ id: "b", usedPercent: null }), card({ id: "c", usedPercent: null }), card({ id: "d", resetIso: iso(-1) })];
  const ids = (selected: string, list = cards) => { const { shown, silent } = splitSilent(list, selected, NOW); return [shown.map(item => item.id), silent.map(item => item.id)]; };
  expect(ids("a")).toEqual([["a", "d"], ["b", "c"]]);
  expect(ids("b")).toEqual([["a", "b", "c", "d"], []]);
  expect(ids("a", cards.slice(0, 2))).toEqual([["a", "b"], []]);
});

test("titles use the plan while it tells subscriptions apart and the account when it does not", () => {
  const product = (item: RosterCard) => item.vendor === "claude" ? "Claude" : "Codex", plan = (item: RosterCard) => item.plan;
  const apart = cardTitles([card({ id: "a", plan: "Max" }), card({ id: "b", vendor: "codex", plan: "Pro" })], product, plan);
  expect(apart.get("a")).toEqual({ title: "Claude Max", short: "Claude" });
  const twins = cardTitles([card({ id: "a", plan: "Max", vendorAccount: "one" }), card({ id: "b", plan: "Max", vendorAccount: "two" })], product, plan);
  expect(twins.get("a")!.title).not.toBe(twins.get("b")!.title);
  const mails = (a: string, b: string, whole = false) => cardTitles([card({ id: "a", plan: "Max", vendorAccount: a }), card({ id: "b", plan: "Max", vendorAccount: b })], product, plan, whole);
  // "Hide data" masks whole addresses only, so the shortened name must not appear then.
  expect(mails("one@example.test", "two@example.test", true).get("a")!.title).toBe("Claude one@example.test");
  expect(mails("one@example.test", "two@example.test").get("a")!.title).toBe("Claude one");
  expect(mails("one@example.test", "one@other.test").get("a")!.title).toBe("Claude one@example.test");
  expect(twins.get("a")!.short).toBe(twins.get("a")!.title);
});

describe("closed windows", () => {
  test("keeps the headline counter's windows only", () => {
    const rows = headlineWindows([window({ key: "week", label: "Weekly" }), window({ key: "five", label: "5 h", windowHours: 5, startIso: iso(-10), resetIso: iso(-5) })], 168);
    expect(rows.map(row => row.key)).toEqual(["week"]);
  });
  test("tells when a full limit ran out, and what an unfinished one left", () => {
    expect(closedWindowEnd(window({ usedPercent: 100, shape: [{ t: 0, pct: 0 }, { t: 75, pct: 100 }, { t: 100, pct: 100 }] }))).toEqual({ kind: "full", hoursBeforeReset: 42 });
    expect(closedWindowEnd(window({ usedPercent: 100 }))).toEqual({ kind: "full", hoursBeforeReset: null });
    expect(closedWindowEnd(window({ usedPercent: 60 }))).toMatchObject({ kind: "left", percent: 40 });
    expect(closedWindowEnd(window({ usedPercent: null }))).toEqual({ kind: "unknown" });
  });
});

describe("value", () => {
  const ratio = (value: number | null, relation: AllowanceRatio["relation"] = null, approximate = false) => ({ month: "2026-12", ratio: value, relation, approximate }) as AllowanceRatio;
  test("names the bigger allowance and turns a bound around with the ratio", () => {
    expect(valueVerdict(ratio(2.4))).toEqual({ factor: 2.4, winner: "b", bound: null });
    expect(valueVerdict(ratio(0.5, "≥"))).toEqual({ factor: 2, winner: "a", bound: "≤" });
    expect(valueVerdict(ratio(2, "≥"))).toMatchObject({ winner: "b", bound: "≥" });
    expect(valueVerdict(ratio(1.02))!.winner).toBe("even");
    expect(valueVerdict(ratio(2, null, true))!.bound).toBe("≈");
    expect(valueVerdict(ratio(null))).toBeNull();
  });
  test("compares months only between exact medians", () => {
    const month = (name: string, median: number | null, lower_bound = false) => ({ month: name, stats: { median, lower_bound } as AllowanceStats });
    expect(allowanceChange([month("2026-10", 100), month("2026-11", null), month("2026-12", 90)])).toMatchObject({ from: "2026-10", percent: expect.closeTo(-10, 6) });
    expect(allowanceChange([month("2026-10", 100, true), month("2026-12", 90)])).toBeNull();
    expect(allowanceChange([month("2026-12", 90)])).toBeNull();
  });
});

test("usage is compared only with a fully recorded range, in tokens once a price is missing", () => {
  const row = (day: string, subtotal: number, tokens: number, unpriced = 0) => ({ day, provider: "claude", model: "opus", tokens, calls: 1, input: tokens, cache_read: 0, cache_write: 0, output: 0,
    credits: { subtotal: 0, priced_calls: 0, unpriced_calls: 0 }, api_usd: { subtotal, priced_calls: 1, unpriced_calls: unpriced } }) as unknown as GlobalUsageRow;
  const rows = [row("2026-12-10", 10, 100), row("2026-12-20", 15, 300)];
  expect(usageChange(rows, "2026-12-16", "2026-12-01", "2026-12-09")).toEqual({ percent: 50, metric: "api_usd" });
  expect(usageChange(rows, "2026-12-16", "2026-12-12", "2026-12-09")).toBeNull();
  expect(usageChange(rows, "2026-12-16", null, "2026-12-09")).toBeNull();
  expect(usageChange([rows[0]!, row("2026-12-20", 15, 300, 1)], "2026-12-16", "2026-12-01", "2026-12-09")?.metric).toBe("user_tokens");
});

test("the simple menu has the four pages and Settings; other screens fall back to their section's page", () => {
  expect(NAVIGATION.filter(inSimpleMenu).map(section => section.id)).toEqual(["overview", "value", "usage", "projects", "settings"]);
  expect(simplePageOf("overview")).toBe("overview");
  expect(simplePageOf("settings")).toBeNull();
  for (const section of NAVIGATION) for (const tab of section.tabs) for (const view of tab.views) {
    const screen = simpleScreenOf(view.screen);
    expect(screen === "settings" || simplePageOf(screen) !== null).toBe(true);
  }
});
