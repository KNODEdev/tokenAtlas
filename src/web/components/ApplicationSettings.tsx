import type { ReactNode } from "react";
import type { OnboardingPreferences, OnboardingState } from "../../shared/onboarding";
import { isLanguage, LANGUAGE_OPTIONS, useI18n } from "../lib/i18n";
import { GhostButton, Selector } from "./ui";
import "./ApplicationSettings.css";

type Panel = OnboardingPreferences["subscriptionPanel"];

/** Settings › Application: what the permanent strip under the header used to hold (user approval 2026-12-22). */
export function ApplicationSettings({ state, busy, error, save, pause, access }: {
  state: OnboardingState; busy: boolean; error: string | null;
  save: (preferences: Partial<OnboardingPreferences>) => void; pause: () => void; access: () => void;
}) {
  const { t, language, setLanguage } = useI18n();
  const { paused, pausing } = state.background;
  const row = (label: string, note: string, control: ReactNode) => <div className="application-setting">
    <div><strong>{label}</strong><small>{note}</small></div>{control}
  </div>;
  return <section className="application-settings" aria-label={t("Application", "Aplikacja")}>
    {error && <p role="alert" className="ui-alert">{error}</p>}
    {row(t("Language", "Język"), t("Of the whole application", "Całej aplikacji"),
      <Selector ariaLabel={t("Language", "Język")} value={language} onChange={value => { if (isLanguage(value)) setLanguage(value); }}
        options={LANGUAGE_OPTIONS.map(({ value, label }) => ({ value, label }))} />)}
    {row(t("Subscription panel", "Panel subskrypcji"), t("The column beside the advanced screens", "Kolumna obok ekranów zaawansowanych"),
      <Selector ariaLabel={t("Subscription panel", "Panel subskrypcji")} value={state.preferences.subscriptionPanel} disabled={busy}
        onChange={value => save({ subscriptionPanel: value as Panel })} options={[
          { value: "auto", label: t("Automatic", "Automatycznie") }, { value: "compact", label: t("Compact", "Kompaktowy") },
          { value: "full", label: t("Full", "Pełny") }, { value: "hidden", label: t("Hidden", "Ukryty") }]} />)}
    {row(t("Background work", "Praca w tle"), pausing ? t("Pausing after the current operation…", "Wstrzymuję po bieżącej operacji…")
      : paused ? t("Paused. Saved results stay available.", "Wstrzymana. Zapisane wyniki pozostają dostępne.")
      : t("Reads new history and limits, then prepares the reports", "Odczytuje nową historię i limity, potem przygotowuje raporty"),
      <GhostButton disabled={busy || pausing} onClick={pause}>{paused ? t("Resume", "Wznów") : t("Pause", "Wstrzymaj")}</GhostButton>)}
    {row(t("Data access", "Dostęp do danych"), t("What tokenAtlas may read and download", "Co tokenAtlas może czytać i pobierać"),
      <GhostButton onClick={access}>{t("Change", "Zmień")}</GhostButton>)}
  </section>;
}
