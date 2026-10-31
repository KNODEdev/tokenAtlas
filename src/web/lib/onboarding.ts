import type { OnboardingAccess, OnboardingPreferences, OnboardingState } from "../../shared/onboarding";
import { assertPrivacyWriteAllowed } from "./privacy";

export function isOnboardingState(value: unknown): value is OnboardingState {
  if (!value || typeof value !== "object") return false;
  const state = value as OnboardingState;
  return state.version === 1 && typeof state.required === "boolean" && typeof state.legacy === "boolean"
    && (state.confirmedAt === null || typeof state.confirmedAt === "string")
    && !!state.access && [state.access.localHistory, state.access.accountLimits, state.access.cloudHistory, state.access.prices].every(value => typeof value === "boolean")
    && !!state.preferences && ["basic", "full"].includes(state.preferences.experience)
    && ["auto", "compact", "full", "hidden"].includes(state.preferences.subscriptionPanel)
    && typeof state.preferences.tourCompleted === "boolean" && !!state.background
    && typeof state.background.paused === "boolean" && typeof state.background.pausing === "boolean";
}

async function request(path = "", body?: unknown, signal?: AbortSignal): Promise<OnboardingState> {
  if (body !== undefined) assertPrivacyWriteAllowed();
  const response = await fetch(`/api/onboarding${path}`, { signal, ...(body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }) });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `Onboarding: ${response.status}`);
  }
  const state: unknown = await response.json();
  if (!isOnboardingState(state))
    throw new Error("Cannot read installation access settings");
  return state;
}
export const onboardingApi = {
  read: (signal?: AbortSignal) => request("", undefined, signal),
  confirm: (access: OnboardingAccess, preferences?: Partial<OnboardingPreferences>) => request("", { access, preferences }),
  preferences: (preferences: Partial<OnboardingPreferences>) => request("/preferences", preferences),
  background: (paused: boolean) => request("/background", { paused }),
};
export function readNavCollapsed(): boolean {
  try { return localStorage.getItem("tokenatlas.nav-collapsed.v1") === "true"; } catch { return false; }
}
export function saveNavCollapsed(value: boolean) {
  try { localStorage.setItem("tokenatlas.nav-collapsed.v1", String(value)); } catch { /* Storage may be unavailable. */ }
}
export function selectedRailMode(preference: OnboardingPreferences["subscriptionPanel"], automatic: "compact" | "full" | "none") {
  return preference === "auto" ? automatic : preference === "hidden" ? "none" : preference;
}

/** Folder writes may require a restart; consent is only granted after those writes succeed. */
export async function confirmFirstRun(access: OnboardingAccess, confirmLocations: () => Promise<unknown>) {
  await onboardingApi.confirm(access);
  await confirmLocations();
}
