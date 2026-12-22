import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, spyOn, test } from "bun:test";
import type { OnboardingState } from "../../shared/onboarding";
import { onboardingApi } from "../lib/onboarding";
import { api } from "../lib/api";
import { findByAttribute, findByText, flushUntil, installTestDom, invoke } from "../lib/test-dom-harness";
import { ApplicationSettings } from "./ApplicationSettings";
import { ViewSwitch } from "./ViewSwitch";
import { OnboardingGate } from "./OnboardingGate";
import { FirstRun } from "../screens/FirstRun";
import type { SetupState } from "../lib/api";
const state: OnboardingState = { version: 1, required: false, legacy: true, confirmedAt: null,
  access: { localHistory: true, accountLimits: true, cloudHistory: false, prices: true },
  preferences: { experience: "full", subscriptionPanel: "hidden", tourCompleted: false }, background: { paused: true, pausing: false } };
test("the header switch fills the current view and reports only a change", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement), chosen: string[] = [];
  try {
    await act(async () => root.render(<ViewSwitch view="basic" onView={view => chosen.push(view)} />));
    expect(findByText(dom.host, "BUTTON", "Simple")!.getAttribute("aria-pressed")).toBe("true");
    expect(findByText(dom.host, "BUTTON", "Advanced")!.getAttribute("aria-pressed")).toBe("false");
    await invoke(findByText(dom.host, "BUTTON", "Simple")!, "onClick"); expect(chosen).toEqual([]);
    await invoke(findByText(dom.host, "BUTTON", "Advanced")!, "onClick"); expect(chosen).toEqual(["full"]);
  } finally { await act(async () => root.unmount()); dom.restore(); }
});
test("Settings › Application holds the panel, background work and data access of the former strip", async () => {
  const dom = installTestDom(), root = createRoot(dom.host as unknown as HTMLElement), calls: string[] = [];
  const render = (background: OnboardingState["background"]) => act(async () => root.render(<ApplicationSettings state={{ ...state, background }} busy={false} error={null}
    save={preferences => calls.push(JSON.stringify(preferences))} pause={() => calls.push("pause")} access={() => calls.push("access")} />));
  try {
    await render({ paused: true, pausing: false });
    expect(findByAttribute(dom.host, "aria-label", "Subscription panel")!.textContent).toContain("Hidden");
    await invoke(findByText(dom.host, "BUTTON", "Resume")!, "onClick");
    await invoke(findByText(dom.host, "BUTTON", "Change")!, "onClick");
    expect(calls).toEqual(["pause", "access"]);
    await render({ paused: false, pausing: false }); expect(findByText(dom.host, "BUTTON", "Pause")).toBeTruthy();
    await render({ paused: true, pausing: true }); expect(dom.host.textContent).toContain("Pausing after the current operation");
  } finally { await act(async () => root.unmount()); dom.restore(); }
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
