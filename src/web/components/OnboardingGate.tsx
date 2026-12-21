import { useEffect, useState, type ReactNode } from "react";
import type { OnboardingState } from "../../shared/onboarding";
import { api } from "../lib/api";
import { onboardingApi } from "../lib/onboarding";
import { useI18n } from "../lib/i18n";
import { FirstRun } from "../screens/FirstRun";
import { Brand } from "./Sidebar";
import { ErrorState } from "./ui";
import { LoadingStatus } from "./LoadingStatus";

export function OnboardingGate({ children }: { children: (state: OnboardingState) => ReactNode }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ onboarding: OnboardingState; needsLocations: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setError(null); setState(null);
    Promise.all([onboardingApi.read(controller.signal), api.setupStatus()]).then(([onboarding, setup]) => {
      if (active) setState({ onboarding, needsLocations: !setup.configured || setup.locations_confirmed === false });
    }).catch(error => { if (active) setError(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; controller.abort(); };
  }, [revision]);
  if (error || !state) return <div className="first-run"><div className="ui-card first-run-panel"><Brand />
    {error ? <ErrorState message={error} onRetry={() => retry(value => value + 1)} />
      : <LoadingStatus label={t("Checking installation access", "Sprawdzam dostęp instalacji")} />}
  </div></div>;
  if (state.onboarding.required || state.needsLocations)
    return <FirstRun onboarding={state.onboarding} onDone={() => retry(value => value + 1)} />;
  return children(state.onboarding);
}
