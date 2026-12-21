import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, spyOn, test } from "bun:test";
import type { OnboardingState } from "../../shared/onboarding";
import { onboardingApi } from "../lib/onboarding";
import { api } from "../lib/api";
import { findByAttribute, findByText, flushUntil, installTestDom, invoke } from "../lib/test-dom-harness";
import { ExperienceControls, OverviewTour } from "./Onboarding";
import { OnboardingGate } from "./OnboardingGate";
import { FirstRun } from "../screens/FirstRun";
import type { SetupState } from "../lib/api";
const state: OnboardingState = { version: 1, required: false, legacy: true, confirmedAt: null,
  access: { localHistory: true, accountLimits: true, cloudHistory: false, prices: true },
  preferences: { experience: "full", subscriptionPanel: "hidden", tourCompleted: false }, background: { paused: true, pausing: false } };
test("controls keep saved Full mode, hidden-panel preference and true paused state", () => {
  const html = renderToStaticMarkup(<ExperienceControls state={state} busy={false} error={null} save={() => {}} pause={() => {}} tour={() => {}} access={() => {}} />);
  expect(html).not.toContain("Show subscriptions"); expect(html).toContain('value="hidden" selected'); expect(html).toContain("Background work paused"); expect(html).toContain("Resume");
  expect(html).toContain('aria-pressed="true">Full');
  const pending = renderToStaticMarkup(<ExperienceControls state={{ ...state, background: { paused: true, pausing: true } }} busy={false} error={null} save={() => {}} pause={() => {}} tour={() => {}} access={() => {}} />);
  expect(pending).toContain("Pausing after the current operation");
});
test("unknown and failed access never mount the analytical app", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  let rejectRead!: (error: Error) => void, mounted = 0;
  const read = spyOn(onboardingApi, "read").mockImplementation(() => new Promise((_, reject) => { rejectRead = reject; }));
  const setup = spyOn(api, "setupStatus").mockResolvedValue({ configured: true, locations_confirmed: true });
  try {
    await act(async () => root.render(<OnboardingGate>{() => { mounted++; return <p>Analyses</p>; }}</OnboardingGate>));
    expect(mounted).toBe(0); expect(dom.host.textContent).toContain("Checking installation access");
    await act(async () => rejectRead(new Error("Access settings unavailable")));
    await flushUntil(() => dom.host.textContent.includes("Access settings unavailable"));
    expect(mounted).toBe(0);
    read.mockResolvedValue(state);
    await invoke(findByText(dom.host, "BUTTON", "Try again") ?? findByText(dom.host, "BUTTON", "Retry")!, "onClick");
    await flushUntil(() => mounted > 0);
    expect(dom.host.textContent).toContain("Analyses");
  } finally { await act(async () => root.unmount()); read.mockRestore(); setup.mockRestore(); dom.restore(); }
});
test("the optional tour has four steps, back, skip, Escape and restores focus", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement);
  let closed = 0, focused = 0;
  try {
    await act(async () => root.render(<OverviewTour onClose={() => closed++} returnFocus={{ focus: () => { focused++; } } as HTMLElement} />));
    expect(dom.host.textContent).toContain("1 / 4"); expect(dom.host.textContent).toContain("not visible");
    await invoke(findByText(dom.host, "BUTTON", "Next")!, "onClick"); expect(dom.host.textContent).toContain("2 / 4");
    await invoke(findByText(dom.host, "BUTTON", "Back")!, "onClick"); expect(dom.host.textContent).toContain("1 / 4");
    await invoke(findByText(dom.host, "BUTTON", "Skip")!, "onClick"); expect(closed).toBe(1);
    await invoke(findByAttribute(dom.host, "role", "dialog")!, "onKeyDown", { key: "Escape", stopPropagation() {} });
    expect(closed).toBe(2);
    await act(async () => root.unmount()); expect(focused).toBe(1);
  } finally { await act(async () => root.unmount()); dom.restore(); }
});

test("first start writes nothing before confirmation and retries folder or consent errors in order", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement), events: string[] = [];
  const setupState: SetupState = { configured: false, reason: null, machine: "fixture", login: "fixture", profile: "fixture",
    archive: { root: "fixture/archive", explicit: false, exists: false, kind: "missing", vendors: [] },
    config: { root: "fixture/config", explicit: false, exists: false, present: [], missing: [], conflicts: [] },
    snapshot: { root: "fixture/snapshot", database: "fixture/database.sqlite", exists: false, explicit: false }, live: [], suggestion: [], notes: [] };
  const setup = spyOn(api, "setup").mockResolvedValue(setupState);
  const save = spyOn(api, "setupSave").mockImplementation(async () => { events.push("folders"); throw new Error("Folder save refused"); });
  const confirm = spyOn(onboardingApi, "confirm").mockImplementation(async () => { events.push("consent"); throw new Error("Consent save refused"); });
  const locations = spyOn(api, "confirmLocations").mockImplementation(async () => { events.push("locations"); return { ok: true, locations_confirmed: true }; });
  let done = 0;
  try {
    await act(async () => root.render(<FirstRun onboarding={{ ...state, required: true, legacy: false }} onDone={() => done++} />));
    await flushUntil(() => dom.host.textContent.includes("Your AI work"));
    expect(events).toEqual([]);
    await invoke(findByText(dom.host, "BUTTON", "Continue")!, "onClick");
    expect(events).toEqual([]); expect(dom.host.textContent).toContain("Network connections");
    await invoke(findByText(dom.host, "BUTTON", "Continue")!, "onClick");
    const start = () => findByText(dom.host, "BUTTON", "Start preparation and analysis")!;
    expect(start().hasAttribute("disabled")).toBe(true);
    await invoke(start(), "onClick"); expect(events).toEqual([]);
    await invoke(findByAttribute(dom.host, "aria-label", "Confirm selected access")!, "onChange", { target: { checked: true } });
    await invoke(start(), "onClick"); await flushUntil(() => dom.host.textContent.includes("Folder save refused"));
    expect(events).toEqual(["folders"]); expect(done).toBe(0);
    save.mockImplementation(async () => { events.push("folders"); return { ok: true, wrote: [], restart_required: false, restart_reason: null, state: setupState }; });
    await invoke(start(), "onClick"); await flushUntil(() => dom.host.textContent.includes("Consent save refused"));
    expect(events).toEqual(["folders", "folders", "consent"]); expect(done).toBe(0);
    confirm.mockImplementation(async () => { events.push("consent"); return state; });
    await invoke(start(), "onClick"); await flushUntil(() => done > 0);
    expect(events.slice(-3)).toEqual(["folders", "consent", "locations"]); expect(done).toBe(1);
  } finally {
    await act(async () => root.unmount()); setup.mockRestore(); save.mockRestore(); confirm.mockRestore(); locations.mockRestore(); dom.restore();
  }
});

for (const historyScope of ["localHistory", "cloudHistory"] as const) {
  test(`configured first start saves unchanged detected profiles for ${historyScope} without replacing subscriptions`, async () => {
    const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement), events: string[] = [];
    const setupState: SetupState = { configured: true, reason: null, machine: "fixture", login: "fixture", profile: "fixture",
      archive: { root: "fixture/archive", explicit: true, exists: true, kind: "archive", vendors: [] },
      config: { root: "fixture/config", explicit: true, exists: true, present: ["accounts.json"], missing: [], conflicts: [] },
      snapshot: { root: "fixture/snapshot", database: "fixture/database.sqlite", exists: false, explicit: false },
      live: [{ vendor: "claude", path: "fixture/claude", exists: true }], profiles: [], notes: [],
      suggestion: [{ id: "fixture-profile", vendor: "claude", machine: "fixture", login: "fixture", home: "fixture/claude",
        found_in: "live", is_this_machine: true, merged_from_login: false }] };
    const access = { localHistory: false, accountLimits: false, cloudHistory: false, prices: false, [historyScope]: true };
    const setup = spyOn(api, "setup").mockResolvedValue(setupState);
    const save = spyOn(api, "setupSave").mockImplementation(async () => {
      events.push("sources"); return { ok: true, wrote: [], restart_required: false, restart_reason: null, state: setupState };
    });
    const confirm = spyOn(onboardingApi, "confirm").mockImplementation(async selected => {
      events.push("consent"); expect(selected).toEqual(access); return state;
    });
    const locations = spyOn(api, "confirmLocations").mockImplementation(async () => {
      events.push("locations"); return { ok: true, locations_confirmed: true };
    });
    let done = false;
    try {
      await act(async () => root.render(<FirstRun onboarding={{ ...state, access, required: true, legacy: false }} onDone={() => { done = true; }} />));
      await flushUntil(() => dom.host.textContent.includes("Your AI work"));
      await invoke(findByText(dom.host, "BUTTON", "Continue")!, "onClick");
      await invoke(findByText(dom.host, "BUTTON", "Continue")!, "onClick");
      expect(events).toEqual([]);
      await invoke(findByAttribute(dom.host, "aria-label", "Confirm selected access")!, "onChange", { target: { checked: true } });
      await invoke(findByText(dom.host, "BUTTON", "Start preparation and analysis")!, "onClick");
      await flushUntil(() => done);
      expect(events).toEqual(["sources", "consent", "locations"]);
      expect(save.mock.calls[0]![0].sources).toEqual([{ vendor: "claude", machine: "fixture", login: "fixture", home: "fixture/claude" }]);
      expect(save.mock.calls[0]![0]).not.toHaveProperty("subscriptions");
    } finally {
      await act(async () => root.unmount()); setup.mockRestore(); save.mockRestore(); confirm.mockRestore(); locations.mockRestore(); dom.restore();
    }
  });
}
