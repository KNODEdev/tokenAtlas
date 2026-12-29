import { expect, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { LimitShares } from "../../shared/limit-shares";
import { api, refreshLiveApiData } from "../lib/api";
import type { RosterCard } from "../lib/roster";
import type { CodexComparisonWindow } from "../../shared/codex-accounting";
import { localSample } from "../../shared/limit-shares";
import { setPrivacyEnabled } from "../lib/privacy";
import { setLanguage } from "../lib/i18n";
import { chooseOption, dropdowns, findByAttribute, findByText, flushUntil, installTestDom, invoke } from "../lib/test-dom-harness";
import { LimitShare, LimitShareProvider, LimitShareSettings, ShareBar, WindowShareChart, useShareCourse, useWindowShare } from "./LimitShare";
import { SubscriptionCards } from "./SubscriptionCards";
import { CapacityCycleList } from "./CapacityCycleList";
import { LimitShareChart } from "./LimitShareChart";

test("monitored zero is exact on the current card, older Overview and the cycle chart, without a reference", async () => {
  const { host, restore } = installTestDom();
  const root = createRoot(host as unknown as Element);
  setLanguage("pl");
  const start = "2026-03-01T00:00:00Z", end = "2026-03-03T00:00:00Z", reset = "2026-03-08T00:00:00Z";
  const empty = { events: 0, unpriced_events: 0, tokens: 0, input: 0, cached: 0, output: 0, fast_tokens: 0,
    unknown_tokens: 0, priced_tokens: 0, credits_low: 0, credits_high: 0, api_standard: 0 };
  const past: CodexComparisonWindow = { id: "past", account: "team", start, end, reset, plan: "prolite",
    window_minutes: 10080, start_percent: 0, end_percent: 12, observed_pp: 12, max_gap_hours: 0, probes: 17,
    start_basis: "reset", meter_sources: ["probe"], first_probe: { ts: start, percent: 6 },
    usage: empty, cycle_usage: empty, unpaired_events: 0, sources: [], models: [],
    evidence: { archive_completeness: "unconfirmed", mode_relevant: true, meter_gaps: [], sources: [],
      declared_sources: [], excluded_events: { counter: 0, plan: 0, reset: 0 } } };
  const next = new Date(Date.now() + 86400000).toISOString();
  const read = spyOn(api, "limitShares").mockResolvedValue({ revision: "a", machine: "PC", machines: ["PC"],
    rules: [{ provider: "codex", account: "team", reference: null }], meters: [{
      provider: "codex", account: "team", counter: "weekly", minutes: 10080,
      monitoring: [{ first: Date.parse(start), last: Date.parse(end) }], references: [],
      recent: [{ id: "now", plan: null, start: reset, end: next, reset: next, through: reset, used: 22,
        local: 0, monitored_empty: true, incomplete: false }],
    }] });
  const older = spyOn(api, "capacityCycles").mockImplementation(async p => ({ ...p, accounts: [
    { account: "team", provider: "codex", counter: "weekly", counter_label: "Weekly", windows: [past] },
  ] }));
  const course = spyOn(api, "limitShareCourse").mockResolvedValue(null);
  function Selected() {
    const view = useWindowShare({ account: "team", provider: "codex", minutes: 10080, start }, 12);
    useShareCourse(view);
    return view && <WindowShareChart view={view} />;
  }
  try {
    await act(async () => root.render(<LimitShareProvider cards={[]}>
      <LimitShare account="team" provider="codex" minutes={10080} reset={next} />
      <Selected />
      <LimitShareChart windows={[past]} provider="codex" />
    </LimitShareProvider>));
    await flushUntil(() => host.textContent.includes("Pozostałe zużycie 12%"));
    expect(host.textContent.split("Moje 0%")).toHaveLength(3);
    expect(host.textContent).not.toContain("≈ 0%");
    expect(findByAttribute(host, "class", "limit-share-track")!.children.map(child => child.style.width)).toEqual(["0%", "12%", "88%"]);
    expect(findByAttribute(host, "class", "limit-share-grid mono")!.children.at(-1)!.textContent).toContain("0%12%88%");
    expect(course).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    read.mockRestore();
    older.mockRestore();
    course.mockRestore();
    restore();
    setLanguage("en");
  }
});

test("live refresh moves the configured share to the new window and preserves the previous reading", async () => {
  const { host, restore } = installTestDom();
  const root = createRoot(host as unknown as Element);
  setLanguage("en");
  const now = Date.now(), at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const old = { id: "old", plan: "tier", start: at(-6000), end: at(7200), reset: at(7200),
    through: at(-90), local: 125, used: 27, incomplete: false };
  const current = { ...old, id: "new", start: at(-60), end: at(14400), reset: at(14400), through: at(-20), local: 40, used: 6 };
  const state: LimitShares = { revision: "saved", machine: "PC", machines: ["PC"],
    rules: [{ provider: "codex", account: "team", reference: "ref" }], meters: [{
      provider: "codex", account: "team", counter: "weekly", minutes: 10080, recent: [old],
      references: [{ plan: "tier", full: 1000, points: 100, from: at(-7000), through: at(-6100), incomplete: false }],
    }] };
  const read = spyOn(api, "limitShares").mockResolvedValue(state);
  const show = (reset: string) => act(async () => root.render(<LimitShareProvider cards={[]}>
    <LimitShare account="team" provider="codex" minutes={10080} reset={reset} />
    <LimitShare account="team" provider="codex" minutes={10080} start={old.start} />
  </LimitShareProvider>));
  try {
    await show(old.reset);
    await flushUntil(() => host.textContent.split("Mine ≈ 12.5%").length === 3);
    await show(at(14401));
    expect(host.textContent).toContain("Mine —");
    read.mockResolvedValue({ ...state, meters: [{ ...state.meters[0]!, recent: [
      current, { ...old, end: current.start, uncertain_end: true },
    ] }] });
    await act(async () => refreshLiveApiData());
    await flushUntil(() => host.textContent.includes("Mine ≈ 4%"));
    expect(host.textContent).toContain("Mine ≈ 12.5%");
    expect(read).toHaveBeenCalledTimes(2);
    await show(old.reset);
    expect(host.textContent).toContain("Mine —");
  } finally {
    await act(async () => root.unmount());
    read.mockRestore();
    restore();
  }
});

test("the card and cycle list show the same share beside the unchanged meter, and never leak a reference in privacy mode", async () => {
  const { host, restore } = installTestDom();
  const root = createRoot(host as unknown as Element);
  setLanguage("en");
  const now = Date.now(), start = new Date(now - 3600000).toISOString(), reset = new Date(now + 600000000).toISOString();
  const usage = { events: 3, unpriced_events: 0, tokens: 10, input: 7, cached: 1, output: 3, fast_tokens: 0,
    unknown_tokens: 0, priced_tokens: 10, credits_low: 200, credits_high: 200, api_standard: 125 };
  const w: CodexComparisonWindow = { id: "one", account: "part", start, end: new Date(now).toISOString(), reset,
    plan: "prolite", plan_detail: { status: "resolved", label: "Pro 5x", multiplier: 5 }, window_minutes: 10080,
    start_percent: 0, end_percent: 40, observed_pp: 40, max_gap_hours: 0, probes: 18,
    usage, sources: [{ ...usage, name: "codex/desktop-editor" }], models: [] };
  const machine = { machine: "desktop", machines: ["desktop"] };
  const sample = localSample(w, machine);
  const state: LimitShares = { revision: "a", ...machine, rules: [{ provider: "codex", account: "part", reference: "ref" }],
    meters: [{ provider: "codex", account: "part", counter: "weekly", minutes: 10080, recent: [sample],
      references: [{ plan: sample.plan!, full: 1000, points: 100, from: start, through: w.end, incomplete: false }] }] };
  const read = spyOn(api, "limitShares").mockResolvedValue(state);
  const past = "2026-02-02T10:00:00.000Z";
  const older = spyOn(api, "capacityCycles").mockImplementation(async p => ({ ...p, accounts: [
    { account: "part", provider: "codex", counter: "weekly", counter_label: "Weekly", windows: [
      { ...w, id: "past", start: past, end: "2026-02-03T09:00:00Z", reset: "2026-02-09T10:00:00Z",
        cycle_end: "2026-02-03T09:00:17Z", cycle_end_basis: "uncertain" as const, promotion_periods: [],
        promotion: { status: "uncertain" as const, factor: null, regime_ids: [], sources: [], notes: [] },
        sources: [{ ...usage, api_standard: 50, name: "codex/desktop-editor" }] },
    ] },
  ] }));
  const card = { id: "part", vendor: "codex", active: true, group: "codex", usedPercent: 40, elapsedPercent: 25,
    resetIso: reset, remainingHours: 120, basis: "gauge", unpricedModels: [], paceRatio: 1.6 } as unknown as RosterCard;
  const reference = { ...card, id: "ref", vendorAccount: "reference@example.test" };
  try {
    await act(async () => root.render(<LimitShareProvider cards={[card, reference]}>
      <SubscriptionCards cards={[card]} columns={1} selected={card.id} onSelect={() => {}} />
      <LimitShareChart windows={[{ ...w, id: "absent", sources: [] }, w]} provider="codex" />
      <CapacityCycleList windows={[w]} markers={[]} basis="observed" creditsAvailable referenceScope="share-test"
        measuresKey="share-test" defaultMeasures={["api_standard"]} empty="" subtitle="" />
      <LimitShare account="part" provider="codex" minutes={300} reset={reset} />
      <LimitShare account="part" provider="codex" minutes={10080} start={past} />
    </LimitShareProvider>));
    await flushUntil(() => host.textContent.includes("Mine ≈ 12.5%"));
    expect(host.textContent.split("Mine ≈ 12.5%")).toHaveLength(3);
    expect(host.textContent).toContain("40%");
    expect(host.textContent).toContain("Mine —");
    const chart = findByAttribute(host, "aria-label", "Share of the full limit by cycle")!;
    const track = findByAttribute(chart, "class", "limit-share-track")!;
    // At 40% used, 125/1000 fills 12.5% of the entire track, not 12.5% of the filled area.
    expect(track.children.map(child => child.style.width)).toEqual(["12.5%", "27.5%", "60%"]);
    expect(findByAttribute(host, "class", "sub-card-bar")!.children[0]!.children.map(child => child.style.width))
      .toEqual(["12.5%", "27.5%", "60%"]);
    expect(track.getAttribute("aria-label")).toContain("Other usage ≈ 27.5%");
    expect(chart.textContent).toContain("reference@example.test");
    expect(chart.textContent).toContain("100% ≈");
    expect(findByAttribute(chart, "class", "limit-share-grid mono")!.children.at(-1)!.textContent).toContain("———60%");
    await flushUntil(() => host.textContent.includes("Mine ≈ 5%"));
    expect(findByText(host, "SPAN", "Mine ≈ 5%")!.getAttribute("title")).toContain("Reset time uncertain");
    expect(older).toHaveBeenCalledTimes(1);
    const title = () => findByText(host, "SPAN", "Mine ≈ 12.5%")!.getAttribute("title");
    expect(title()).toContain("reference@example.test");
    await act(async () => setPrivacyEnabled(true));
    expect(title()).not.toContain("reference@example.test");
    expect(chart.textContent).not.toContain("reference@example.test");
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    read.mockRestore();
    older.mockRestore();
    setPrivacyEnabled(false);
    restore();
  }
});

test("an estimate slightly above the meter shows the whole reading and keeps the raw figure in the tooltip", async () => {
  const { host, restore } = installTestDom();
  const root = createRoot(host as unknown as Element);
  setLanguage("en");
  const start = "2026-03-01T00:00:00Z", older = "2026-02-22T00:00:00Z", end = "2026-03-08T00:00:00Z";
  const sample = { id: "one", plan: "tier", start, end, reset: end, through: end, local: 217, used: 19, incomplete: false, uncertain_end: true };
  const read = spyOn(api, "limitShares").mockResolvedValue({ revision: "a", machine: "PC", machines: ["PC"],
    rules: [{ provider: "codex", account: "part", reference: "ref" }], meters: [{
      provider: "codex", account: "part", counter: "weekly", minutes: 10080,
      references: [{ plan: "tier", full: 1000, points: 100, from: start, through: end, incomplete: false }],
      recent: [sample, { ...sample, id: "two", start: older, local: 240 }],
    }] });
  const course = spyOn(api, "limitShareCourse").mockResolvedValue(null);
  function Selected() {
    const view = useWindowShare({ account: "part", provider: "codex", minutes: 10080, start }, 19);
    useShareCourse(view);
    return view?.split ? <ShareBar split={view.split} /> : null;
  }
  try {
    await act(async () => root.render(<LimitShareProvider cards={[]}>
      <LimitShare account="part" provider="codex" minutes={10080} start={start} />
      <LimitShare account="part" provider="codex" minutes={10080} start={older} />
      <Selected />
    </LimitShareProvider>));
    await flushUntil(() => host.textContent.includes("Mine ≈ 19%"));
    expect(findByText(host, "SPAN", "Mine ≈ 19%")!.getAttribute("title")).toContain("The reference gives ≈ 21.7%");
    expect(findByText(host, "SPAN", "Mine ≈ 19%")!.getAttribute("title")).toContain("Reset time uncertain");
    expect(findByText(host, "SPAN", "Mine —")!.getAttribute("title")).toContain("exceeds the account reading");
    const track = findByAttribute(host, "class", "limit-share-track")!;
    expect(track.children.map(child => child.style.width)).toEqual(["19%", "0%", "81%"]);
    expect(course).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    read.mockRestore();
    course.mockRestore();
    restore();
  }
});

test("a detected account can be marked partial, linked, refreshed and unmarked without a declared subscription", async () => {
  const { host, restore } = installTestDom();
  const root = createRoot(host as unknown as Element);
  setLanguage("pl");
  const account = { provider: "codex", account: "part", aliases: ["part"], label: "Team" };
  const ref = { ...account, account: "ref", aliases: ["ref"], label: "Work" };
  const start = "2026-03-01T00:00:00Z", end = "2026-03-08T00:00:00Z";
  const partial = { provider: "codex", account: "part", reference: "ref" };
  let state: LimitShares = { revision: "a", rules: [], machine: "PC", machines: ["PC"], meters: [{
    provider: "codex", account: "part", counter: "weekly", minutes: 10080,
    references: [{ plan: "tier", full: 1000, points: 100, from: start, through: end, incomplete: true }],
    recent: [{ id: "one", plan: "tier", start, end, reset: end, through: end, local: 106, used: 13, incomplete: false }],
  }] };
  const read = spyOn(api, "limitShares").mockImplementation(async () => state);
  const save = spyOn(api, "saveLimitShare").mockImplementation(async edit => {
    state = { ...state, revision: edit.partial ? "b" : "c", rules: edit.partial ? [partial] : [] };
    return state;
  });
  try {
    await act(async () => root.render(<LimitShareProvider cards={[]}>
      <LimitShareSettings account={account} accounts={[account, ref]} />
      <LimitShare account="part" provider="codex" minutes={10080} start={start} />
      <LimitShare account="ref" provider="codex" minutes={10080} start={start} />
    </LimitShareProvider>));
    const change = (checked: boolean) => invoke(findByText(host, "INPUT", "")!, "onChange", { currentTarget: { checked } });
    const submit = () => invoke(findByText(host, "BUTTON", "Zapisz")!, "onClick");
    await flushUntil(() => host.textContent.includes("Konto częściowe"));
    expect(host.textContent).not.toContain("Moje");
    await change(true);
    await chooseOption(dropdowns(host)[0]!, "ref");
    await submit();
    expect(save).toHaveBeenCalledWith({ ...partial, revision: "a", partial: true });
    await flushUntil(() => host.textContent.includes("Moje ≈ 10,6%"));
    expect(host.textContent.split("Moje")).toHaveLength(2);
    expect(findByText(host, "SPAN", "Moje ≈ 10,6%")?.getAttribute("title")).toContain("Tylko wyceniony ruch");
    await change(false);
    await submit();
    expect(save).toHaveBeenCalledWith({ ...partial, revision: "b", partial: false, reference: null });
    await flushUntil(() => !host.textContent.includes("Moje"));
  } finally {
    await act(async () => root.unmount());
    read.mockRestore();
    save.mockRestore();
    restore();
    setLanguage("en");
  }
});
