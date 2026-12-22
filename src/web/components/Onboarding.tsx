import type { OnboardingAccess } from "../../shared/onboarding";
import { useI18n } from "../lib/i18n";
import { Facts, Fact, HelpDot } from "./ui";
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
