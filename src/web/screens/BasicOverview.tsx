import type { RosterCard } from "../lib/roster";
import { ALL_ACCOUNT, subscriptionName } from "../lib/roster";
import type { RailWindow } from "../lib/windows";
import type { CycleView } from "../lib/cycle";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { useI18n } from "../lib/i18n";
import { basicAmount, combineWindowProjects } from "../lib/basic-overview";
import { windowProjectsForScope } from "../lib/window-projects";
import { compact, dayTime, pct, usd } from "../lib/format";
import { ProjectWindowChart, projectColors } from "../components/WindowProjects";
import { EmptyState, ErrorState, GhostButton, HelpDot, LoadingCard, Table, Td, Th } from "../components/ui";
import { MetricReportSummary, metricReportScopes } from "../components/MetricReports";

export function BasicOverview({ account, cards, range, window, cycle, busy, paused = false, onSources, onProjects, onUsage, onFull, onCapacity, onSpeed }: {
  account: string; cards: RosterCard[]; range: { from: string; until: string } | null;
  window: RailWindow | null; cycle: CycleView | null; busy: boolean;
  paused?: boolean; onCapacity: () => void; onSpeed: () => void;
  onSources: () => void; onProjects: () => void; onUsage: () => void; onFull: () => void;
}) {
  const { t } = useI18n();
  const real = cards.filter(card => card.id !== ALL_ACCOUNT && (account === ALL_ACCOUNT ? card.active : card.id === account));
  const accountsKey = real.map(card => card.id).sort().join("\0");
  const state = useAsync(async signal => {
    if (!range || !real.length) return null;
    const reports = await Promise.all(real.map(card => api.windowProjects({ account: card.id, ...range }, signal)));
    if (reports.some((report, index) => !windowProjectsForScope(report, real[index]!.id, range.from, range.until)))
      throw new Error("Project report does not match the selected scope");
    return combineWindowProjects(reports, account, range.from, range.until);
  }, [account, accountsKey, range?.from, range?.until]);
  const data = state.data;
  const displayed = data;
  const missing = t("No reading", "Brak odczytu");
  return <div className="basic-overview">
    <section className="basic-section" data-tour="limits"><div className="basic-section-head"><h2>{t("Limits and reset", "Limity i reset")}</h2>
      <HelpDot label={t("Reading sources", "Źródła odczytów")}>{t("Percentages and resets come from the same subscription roster and selected windows as Full view. Estimated or stale readings remain labeled. Different subscriptions have separate limits.", "Procenty i daty resetu pochodzą z tego samego rosteru i wybranych okien co w widoku Pełnym. Odczyty szacowane i nieaktualne zachowują oznaczenia. Subskrypcje mają osobne limity.")}</HelpDot>
      <GhostButton onClick={onFull}>{t("More analyses", "Więcej analiz")}</GhostButton></div>
      {!real.length ? <EmptyState title={busy ? t("Preparing subscriptions", "Przygotowuję subskrypcje") : t("No connected data yet", "Brak podłączonych danych")}
        detail={t("Ready history appears here as it is saved. Missing sources are not zero usage.", "Gotowa historia pojawi się po zapisie. Brak źródeł nie oznacza zerowego zużycia.")}
        action={<GhostButton onClick={onSources}>{t("Choose sources", "Wybierz źródła")}</GhostButton>} /> : <div className="basic-limits">{real.map(card => {
          const selectedCycle = account !== ALL_ACCOUNT ? cycle : null, selectedWindow = account !== ALL_ACCOUNT ? window : null;
          const percent = selectedCycle ? selectedCycle.usedPercent : selectedWindow ? selectedWindow.usedPercent : card.usedPercent;
          const reset = selectedCycle ? selectedCycle.resetIso : selectedWindow ? selectedWindow.resetIso : card.resetIso;
          const measured = selectedWindow ? selectedWindow.percentBasis === "measured" || selectedWindow.percentBasis === "manual" : selectedCycle ? selectedCycle.basis === "gauge" : card.percentMeasured;
          return <div className="basic-limit" key={card.id}><div className="basic-limit-head"><strong>{subscriptionName(card)} <HelpDot label={t("Measurement details", "Szczegóły pomiaru")}>{selectedCycle?.resultLabel ?? selectedWindow?.note ?? card.noteLong}</HelpDot></strong>
            <span className={percent == null ? "ui-missing" : "ui-figure"}>{basicAmount(percent, value => `${measured ? "" : "≈ "}${pct(value, 1)}`, missing)}</span></div>
            <p>{percent == null ? card.emptyReason ?? missing : t("used", "wykorzystano")}{selectedCycle ? ` · ${selectedCycle.label}` : selectedWindow ? ` · ${selectedWindow.label}` : card.windowLabel ? ` · ${card.windowLabel}` : ""}</p>
            {percent != null && <div className="basic-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} /></div>}
            <p>{reset ? `${t("Reset", "Reset")}: ${dayTime(reset)}` : t("Reset not provided", "Brak daty resetu")}</p>
            {!selectedCycle && (!selectedWindow || selectedWindow.isCurrent) && card.probe?.state !== "fresh" && card.probe?.line && <p>{card.probe.line}</p>}
            {card.second && !selectedCycle && !selectedWindow && <p>{card.second.label}: {basicAmount(card.second.usedPercent, value => pct(value, 1), missing)}</p>}
          </div>;
        })}</div>}
    </section>
    <MetricReportSummary scopes={metricReportScopes(cards, account)} paused={paused} onCapacity={onCapacity} onSpeed={onSpeed} />
    <section className="basic-section" data-tour="usage"><div className="basic-section-head"><h2>{t("Usage over time", "Zużycie w czasie")}</h2>
      <HelpDot label={t("History coverage", "Kompletność historii")}>{t("Recorded history only. A missing source or cloud import can leave this view incomplete.", "Tylko zapisana historia. Brak źródła lub importu z chmury może oznaczać niepełny obraz.")}</HelpDot>
      <GhostButton onClick={onUsage}>{t("Usage details", "Szczegóły zużycia")}</GhostButton></div>
      {range && <p className="basic-coverage">{dayTime(range.from)} → {dayTime(range.until)} · {t("recorded tokens", "zapisane tokeny")}</p>}
      {busy && <p className="basic-coverage">{t("History is still being prepared; the saved portion is shown below.", "Historia jest jeszcze przygotowywana; poniżej widać zapisaną część.")}</p>}
      {state.error ? <ErrorState message={state.error} onRetry={state.reload} /> : state.loading && !data ? <LoadingCard label={t("Loading saved usage", "Wczytuję zapisane zużycie")} />
        : displayed?.projects.length ? <ProjectWindowChart data={displayed} colors={projectColors(displayed.projects)} />
        : <EmptyState title={range ? t("No recorded usage in this range", "Brak zapisanego zużycia w tym zakresie") : t("No established window yet", "Brak ustalonego okna")}
          detail={t("This does not establish zero usage. Check your sources and background progress.", "To nie potwierdza zerowego zużycia. Sprawdź źródła i postęp pracy w tle.")}
          action={<GhostButton onClick={onSources}>{t("Check sources", "Sprawdź źródła")}</GhostButton>} />}
    </section>
    <section className="basic-section" data-tour="projects"><div className="basic-section-head"><h2>{t("Projects", "Projekty")}</h2>
      <HelpDot label={t("API equivalent", "Ekwiwalent API")}>{t("API equivalent is a catalog valuation of recorded usage, not a subscription payment. Incomplete prices are marked ≥.", "Ekwiwalent API to wycena zapisanego zużycia według cennika, nie płatność za subskrypcję. Niepełne ceny oznaczamy ≥.")}</HelpDot>
      <GhostButton onClick={onProjects}>{t("All projects", "Wszystkie projekty")}</GhostButton></div>
      {displayed?.projects.length ? <Table tableId="basic-overview-projects"><thead><tr><Th>{t("Project", "Projekt")}</Th><Th align="right">{t("Tokens", "Tokeny")}</Th><Th align="right">{t("API equivalent", "Ekwiwalent API")}</Th></tr></thead><tbody>
        {displayed.projects.slice(0, 5).map(row => <tr key={row.project_id ?? "unassigned"}><Td>{row.name ?? t("Unassigned", "Nieprzypisane")}</Td>
          <Td mono align="right">{compact(row.tokens)}</Td><Td mono align="right">{row.api_usd === null ? t("Not priced", "Brak wyceny") : `${row.unpriced_calls || row.unknown_mode_tokens ? "≥ " : ""}${usd(row.api_usd)}`}</Td></tr>)}
      </tbody></Table> : <p className="ui-missing">{t("Project totals appear after usage is recorded.", "Sumy projektów pojawią się po zapisaniu zużycia.")}</p>}
    </section>
  </div>;
}
