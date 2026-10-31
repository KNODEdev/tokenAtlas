export interface OnboardingAccess {
  localHistory: boolean;
  accountLimits: boolean;
  cloudHistory: boolean;
  prices: boolean;
}
export interface OnboardingPreferences {
  experience: "basic" | "full";
  subscriptionPanel: "auto" | "compact" | "full" | "hidden";
  tourCompleted: boolean;
}
export interface OnboardingState {
  version: 1;
  required: boolean;
  legacy: boolean;
  confirmedAt: string | null;
  access: OnboardingAccess;
  preferences: OnboardingPreferences;
  background: { paused: boolean; pausing: boolean };
}
