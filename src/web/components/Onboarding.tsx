import { useEffect, useRef, useState } from "react";
import type { OnboardingAccess, OnboardingPreferences, OnboardingState } from "../../shared/onboarding";
import { useI18n } from "../lib/i18n";
import { GhostButton, Facts, Fact, HelpDot } from "./ui";
import "./Onboarding.css";

export function WelcomePurpose() {
  const { t } = useI18n();
  return <div className="onboarding-purpose">
    <h1>{t("Your AI work, in one place", "Twoja praca z AI, w jednym miejscu")}</h1>
    <p className="onboarding-lead">{t("See your limits, understand your usage and find the projects behind it.", "Sprawdź limity, zrozum zużycie i zobacz, na jakie projekty pracujesz.")}</p>
    <Facts><Fact label={t("Limits", "Limity")} value={t("Usage and reset", "Wykorzystanie i reset")} />
      <Fact label={t("Usage", "Zużycie")} value={t("Changes over time", "Zmiany w czasie")} />
      <Fact label={t("Projects", "Projekty")} value={t("Projects behind usage", "Projekty za zużyciem")} /></Facts>
    <p>{t("Choose the data tokenAtlas may read; preparation starts after you confirm the summary.", "Wybierz dane, które tokenAtlas może odczytać; przygotowanie zacznie się po potwierdzeniu podsumowania.")} <HelpDot label={t("Before confirmation", "Przed potwierdzeniem")}>
      {t("The next step detects folder locations only. Reading and archiving history waits for your confirmation.", "Następny krok wykrywa tylko lokalizacje folderów. Odczyt i archiwizacja historii czekają na potwierdzenie.")}</HelpDot></p>
  </div>;
}
function useAccessOptions() {
  const { t } = useI18n();
  return [
    { key: "localHistory" as const, label: t("Local work history", "Lokalna historia pracy"), place: t("This computer", "Ten komputer"),
      note: t("Read selected provider folders and copy originals to your archive. They may contain conversations, tool arguments and code.", "Odczyt wybranych folderów dostawców i kopia oryginałów w archiwum. Mogą zawierać rozmowy, argumenty narzędzi i kod.") },
    { key: "accountLimits" as const, label: t("Account limits", "Limity kont"), place: t("Providers", "Dostawcy"),
      note: t("Use existing sign-ins to read limits from configured providers. Without a reading, the dashboard says so.", "Odczyt limitów u skonfigurowanych dostawców przez dostępne logowanie. Bez odczytu pulpit pokaże brak danych.") },
    { key: "cloudHistory" as const, label: t("Claude cloud history", "Historia Claude z chmury"), place: t("Claude account", "Konto Claude"),
      note: t("Download cloud sessions using the local Claude profile and its trusted-device sign-in.", "Pobieranie sesji z chmury przez lokalny profil Claude i jego logowanie zaufanego urządzenia.") },
    { key: "prices" as const, label: t("Prices and exchange rates", "Cenniki i kursy walut"), place: t("Price sources", "Źródła cen"),
      note: t("Update price catalogs and exchange rates for API-equivalent valuation. This is separate from subscription payments.", "Aktualizacja cenników i kursów do wyceny ekwiwalentu API. To osobna miara niż płatność za subskrypcję.") },
  ];
}
export function AccessChoices({ access, onChange, disabled = false }: { access: OnboardingAccess; onChange: (value: OnboardingAccess) => void; disabled?: boolean }) {
  const options = useAccessOptions(), { t } = useI18n();
  return <div className="onboarding-access">
    {[false, true].map(network => <fieldset key={String(network)} disabled={disabled}><legend>{network ? t("Network connections · optional", "Połączenia sieciowe · opcjonalne") : t("On this computer", "Na tym komputerze")}</legend>
      {options.filter(option => (option.key !== "localHistory") === network).map(option =>
        <label key={option.key} className="onboarding-source"><input type="checkbox" checked={access[option.key]}
          onChange={event => onChange({ ...access, [option.key]: event.target.checked })} />
          <span><strong>{option.label}</strong><small>{option.note}</small></span><span className="ui-tag">{option.place}</span></label>)}
    </fieldset>)}
    <p className="onboarding-fine">{t("Choices apply to future work. Previously saved data stays available. A folder synchronized by another service follows that service's sharing rules.", "Wybór dotyczy przyszłej pracy. Wcześniej zapisane dane pozostają dostępne. Folder synchronizowany przez inną usługę podlega jej zasadom udostępniania.")}</p>
  </div>;
}
export function AccessSummary({ access, archive }: { access: OnboardingAccess; archive: string }) {
  const options = useAccessOptions(), { t } = useI18n();
  return <div className="onboarding-summary">
    <p>{t("The application will save your source configuration, confirm access, then prepare the selected data in the background.", "Aplikacja zapisze konfigurację źródeł, potwierdzi dostęp i przygotuje wybrane dane w tle.")}</p>
    <ul>{options.map(option => <li key={option.key}><strong>{option.label}</strong><span className={access[option.key] ? undefined : "ui-missing"}>{access[option.key] ? t("Enabled", "Włączone") : t("Not enabled", "Wyłączone")}</span></li>)}</ul>
    <p>{t("Archive", "Archiwum")}: <span className="mono">{archive}</span></p>
    <p className="onboarding-fine">{t("Reading history, fetching cloud sessions and preparing reports are separate stages. Ready results appear as they are saved; missing history remains marked.", "Odczyt historii, pobieranie sesji z chmury i przygotowanie raportów to osobne etapy. Gotowe wyniki pojawią się po zapisie; braki historii pozostaną oznaczone.")}</p>
  </div>;
}

export function ExperienceControls({ state, busy, error, save, pause, tour, access }: {
  state: OnboardingState; busy: boolean; error: string | null;
  save: (preferences: Partial<OnboardingPreferences>) => void; pause: () => void; tour: () => void; access: () => void;
}) {
  const { t } = useI18n();
  return <div className="experience-controls" data-tour="panels">
    <div className="experience-group"><span>{t("View", "Widok")}</span><div className="ui-choice" role="group" aria-label={t("View", "Widok")}>
      {(["basic", "full"] as const).map(value => <button key={value} type="button" disabled={busy}
        aria-pressed={state.preferences.experience === value} onClick={() => save({ experience: value })}>{value === "basic" ? t("Basic", "Podstawowy") : t("Full", "Pełny")}</button>)}</div>
    </div>
    <div className="experience-group"><label htmlFor="subscription-panel-choice">{t("Subscriptions", "Subskrypcje")}</label>
      <select id="subscription-panel-choice" className="ui-input" disabled={busy} value={state.preferences.subscriptionPanel}
        onChange={event => save({ subscriptionPanel: event.target.value as OnboardingPreferences["subscriptionPanel"] })}>
        <option value="auto">{t("Automatic", "Automatycznie")}</option><option value="compact">{t("Compact", "Kompaktowy")}</option>
        <option value="full">{t("Full", "Pełny")}</option><option value="hidden">{t("Hidden", "Ukryty")}</option>
      </select>
    </div>
    <div className="experience-background">{(state.background.pausing || state.background.paused) && <span role="status">{state.background.pausing ? t("Pausing after the current operation…", "Wstrzymuję po bieżącej operacji…")
      : t("Background work paused", "Praca w tle wstrzymana")}</span>}
      <GhostButton disabled={busy || state.background.pausing} onClick={pause}>{state.background.paused ? t("Resume", "Wznów") : t("Pause", "Wstrzymaj")}</GhostButton></div>
    <GhostButton onClick={access}>{t("Data access", "Dostęp do danych")}</GhostButton>
    <GhostButton onClick={tour} title={t("Help: an optional four-step overview tour", "Pomoc: dobrowolny przewodnik po pulpicie w czterech krokach")}>{t("Tour", "Przewodnik")}</GhostButton>
    {error && <span className="experience-error" role="alert">{error}</span>}
  </div>;
}

export function OverviewTour({ onClose, returnFocus }: { onClose: () => void; returnFocus: HTMLElement | null }) {
  const { t } = useI18n(), [step, setStep] = useState(0);
  const panel = useRef<HTMLElement>(null), [available, setAvailable] = useState(true);
  const lessons = [
    { target: "limits", title: t("Limits and reset", "Limity i reset"), body: t("Account readings show what remains and when a limit resets. A missing reading is never zero usage.", "Odczyty konta pokazują dostępny limit i reset. Brak odczytu nigdy nie oznacza zerowego zużycia.") },
    { target: "usage", title: t("Usage over time", "Zużycie w czasie"), body: t("This chart uses saved usage for the selected scope. Incomplete sources can leave gaps.", "Wykres korzysta z zapisanego zużycia w wybranym zakresie. Niepełne źródła mogą zostawiać luki.") },
    { target: "projects", title: t("Projects", "Projekty"), body: t("Projects use the same recorded history. API equivalent describes catalog valuation, not a payment.", "Projekty korzystają z tej samej zapisanej historii. Ekwiwalent API jest wyceną cennikową, nie płatnością.") },
    { target: "panels", title: t("Your workspace", "Twój pulpit"), body: t("Choose Basic or Full and control the subscription panel here. Navigation collapses independently. All analyses remain accessible.", "Tutaj wybierzesz widok Podstawowy lub Pełny i panel subskrypcji. Menu zwija się osobno. Wszystkie analizy pozostają dostępne.") },
  ];
  const lesson = lessons[step]!;
  useEffect(() => {
    const target = document.querySelector<HTMLElement>(`[data-tour="${lesson.target}"]`);
    setAvailable(!!target); target?.classList.add("onboarding-tour-target");
    target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    panel.current?.focus();
    return () => target?.classList.remove("onboarding-tour-target");
  }, [lesson.target]);
  useEffect(() => () => returnFocus?.focus(), [returnFocus]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return <section ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-describedby="tour-body"
    className="onboarding-tour ui-card" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <span className="onboarding-fine">{step + 1} / {lessons.length}</span><h2 id="tour-title">{lesson.title}</h2><p id="tour-body">{lesson.body}</p>
    {!available && <p className="onboarding-fine">{t("This section is not visible in the current view. You can continue or return to Overview.", "Ta sekcja nie jest widoczna w obecnym widoku. Możesz kontynuować albo wrócić do Przeglądu.")}</p>}
    <div className="ui-toolbar"><GhostButton onClick={onClose}>{t("Skip", "Pomiń")}</GhostButton><span className="ui-spacer" />
      <GhostButton disabled={step === 0} onClick={() => setStep(value => value - 1)}>{t("Back", "Wstecz")}</GhostButton>
      <GhostButton emphasis onClick={() => step === lessons.length - 1 ? onClose() : setStep(value => value + 1)}>{step === lessons.length - 1 ? t("Done", "Gotowe") : t("Next", "Dalej")}</GhostButton></div>
  </section>;
}
