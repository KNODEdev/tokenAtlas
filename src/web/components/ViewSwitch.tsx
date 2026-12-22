import type { OnboardingPreferences } from "../../shared/onboarding";
import { useI18n } from "../lib/i18n";

export type ViewMode = OnboardingPreferences["experience"];

/** Simple | Advanced in the header; the chosen one is filled (user approval 2026-12-22). */
export function ViewSwitch({ view, onView, compact = false }: { view: ViewMode; onView: (view: ViewMode) => void; compact?: boolean }) {
  const { t } = useI18n();
  const options = [
    { value: "basic" as const, label: t("Simple", "Prosty"), title: t("Four pages with the answers that matter most", "Cztery strony z najważniejszymi odpowiedziami") },
    { value: "full" as const, label: t("Advanced", "Zaawansowany"), title: t("The whole application: every analysis, table and setting", "Cała aplikacja: wszystkie analizy, tabele i ustawienia") },
  ];
  return <div className="shell-view" role="group" aria-label={t("View", "Widok")} data-tour-view>
    {!compact && <span aria-hidden="true">{t("View", "Widok")}</span>}
    {options.map(option => <button key={option.value} type="button" aria-pressed={view === option.value} title={option.title}
      onClick={() => { if (view !== option.value) onView(option.value); }}>{option.label}</button>)}
  </div>;
}
