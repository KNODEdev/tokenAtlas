import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { OnboardingState } from "../../shared/onboarding";
import { confirmFirstRun, isOnboardingState, onboardingApi, selectedRailMode } from "./onboarding";
import { setPrivacyEnabled } from "./privacy";

const state: OnboardingState = { version: 1, required: false, legacy: false, confirmedAt: "2026-10-31T12:00:00Z",
  access: { localHistory: true, accountLimits: false, cloudHistory: false, prices: false },
  preferences: { experience: "basic", subscriptionPanel: "compact", tourCompleted: false }, background: { paused: false, pausing: false } };
afterEach(() => { setPrivacyEnabled(false); });

test("unknown, missing and future consent states never validate as permission", () => {
  expect(isOnboardingState(null)).toBe(false);
  expect(isOnboardingState({ ...state, version: 2 })).toBe(false);
  expect(isOnboardingState({ ...state, access: {} })).toBe(false);
  expect(isOnboardingState({ ...state, background: null })).toBe(false);
  expect(isOnboardingState(state)).toBe(true);
});
test("an explicit subscription panel survives every viewport choice", () => {
  for (const viewport of ["none", "compact", "full"] as const) {
    expect(selectedRailMode("hidden", viewport)).toBe("none");
    expect(selectedRailMode("full", viewport)).toBe("full");
    expect(selectedRailMode("compact", viewport)).toBe("compact");
    expect(selectedRailMode("auto", viewport)).toBe(viewport);
  }
});
describe("consent and location sequencing", () => {
  test("confirms access before allowing locations to start work", async () => {
    const events: string[] = [];
    const confirm = spyOn(onboardingApi, "confirm").mockImplementation(async access => {
      expect(access).toEqual(state.access); events.push("consent"); return state;
    });
    try {
      await confirmFirstRun(state.access, async () => { events.push("locations"); });
      expect(events).toEqual(["consent", "locations"]);
    } finally { confirm.mockRestore(); }
  });
  test("a refused consent write never confirms locations", async () => {
    let locations = false;
    const confirm = spyOn(onboardingApi, "confirm").mockRejectedValue(new Error("access save failed"));
    try {
      await expect(confirmFirstRun(state.access, async () => { locations = true; })).rejects.toThrow("access save failed");
      expect(locations).toBe(false);
    } finally { confirm.mockRestore(); }
  });
  test("privacy read-only mode prevents preferences and pause writes", async () => {
    setPrivacyEnabled(true);
    const fetcher = spyOn(globalThis, "fetch");
    try {
      await expect(onboardingApi.preferences({ experience: "full" })).rejects.toThrow("Privacy mode is read-only");
      await expect(onboardingApi.background(true)).rejects.toThrow("Privacy mode is read-only");
      expect(fetcher).not.toHaveBeenCalled();
    } finally { fetcher.mockRestore(); }
  });
});
