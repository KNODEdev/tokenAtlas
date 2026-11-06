import { useRef, useState } from "react";
import type { MetricName, MetricReport, MetricResult } from "../../shared/metric-report";
import { metricReportsApi } from "../lib/api/metric-reports";
import { useAsync } from "../lib/useAsync";
import { useI18n } from "../lib/i18n";
import { dayTime, pct } from "../lib/format";
import { ALL_ACCOUNT, subscriptionName, type RosterCard } from "../lib/roster";
import { latestMetricCorrection, metricChange, metricCohort, metricLabel, metricPeriod, metricQuality, metricReason, metricValue } from "../lib/metric-reports";
import { AccountPeriodDrawer } from "./AccountPeriodDrawer";
import { MetricHistoryChart } from "./MetricHistoryChart";
import { EmptyState, ErrorState, Fact, FactNote, Facts, GhostButton, HelpDot, LoadingCard, Picker, Table, TableRow, Tabs, Td, Th } from "./ui";

export interface MetricReportScope { account: string; provider: string; label: string }
export function metricReportScopes(cards: RosterCard[], account: string): MetricReportScope[] {
  const all = account === ALL_ACCOUNT || account === "all";
  return cards.filter(card => card.id !== ALL_ACCOUNT && (all ? card.active : card.id === account))
    .map(card => ({ account: card.id, provider: card.group === "openai" ? "codex" : card.group, label: subscriptionName(card) }));
}

function ReportScope({ scopes, scope, onChange }: { scopes: MetricReportScope[]; scope: MetricReportScope | undefined; onChange: (account: string) => void }) {
  const { t } = useI18n();
  return scopes.length > 1 ? <Picker label={t("Report subscription", "Subskrypcja raportu")} value={scope?.account ?? ""} onChange={onChange}
    options={scopes.map(item => ({ value: item.account, title: item.label, group: item.provider }))} />
    : scope ? <span className="mono">{scope.label}</span> : null;
}

export function MetricReportSummary({ scopes, paused, onCapacity, onSpeed }: {
  scopes: MetricReportScope[]; paused: boolean; onCapacity: () => void; onSpeed: () => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(null);
  const scope = scopes.find(item => item.account === selected) ?? scopes[0];
  const state = useAsync(signal => scope ? metricReportsApi.latest(scope, signal) : Promise.resolve(null), [scope?.account, scope?.provider]);
  const report = state.data?.report;
  const [history, setHistory] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const openHistory = () => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setHistory(true); };
  const capacity = report?.metrics.find(metric => metric.metric === "capacity");
  const speed = report?.metrics.find(metric => metric.metric === "throughput");
  const ttft = report?.metrics.find(metric => metric.metric === "ttft");
  const change = capacity?.comparable ? capacity : speed;
  return <section className="basic-section" aria-label={t("Measurement facts", "Fakty pomiarowe")}>
    <div className="basic-section-head"><h2>{t("Measurements", "Pomiary")}</h2>
      <ReportScope scopes={scopes} scope={scope} onChange={setSelected} />
      <HelpDot label={t("Report scope", "Zakres raportu")}>{t("Saved results for the named subscription. Each metric keeps its own UTC observation period, cohort and data quality. Capacity is an API-equivalent estimate per USD of dated plan price, not a payment or saving.", "Zapisane wyniki wskazanej subskrypcji. Każda miara ma własny okres UTC, kohortę i jakość danych. Pojemność to szacunek ekwiwalentu API na USD datowanej ceny planu, nie płatność ani oszczędność.")}</HelpDot>
      <GhostButton disabled={!scope} onClick={openHistory}>{t("Report history", "Historia raportów")}</GhostButton></div>
    {paused && <p className="basic-coverage" role="status">{t("Background work paused · saved reports remain available", "Praca w tle wstrzymana · zapisane raporty są dostępne")}</p>}
    {state.error && <ErrorState message={state.error} onRetry={state.reload} />}
    {state.loading && !report ? <LoadingCard label={t("Loading saved measurements", "Wczytuję zapisane pomiary")} height={100} />
      : !report ? !state.error && <EmptyState title={state.data?.preparation === "preparing" ? t("Preparing measurements", "Przygotowuję pomiary") : t("No saved report yet", "Brak zapisanego raportu")}
        detail={t("Missing measurements are not zero. Reports appear after their dependencies are prepared in the background.", "Brak pomiarów nie oznacza zera. Raporty pojawią się po przygotowaniu zależności w tle.")} />
      : <>
        {(state.loading || state.data?.preparation === "preparing") && <p className="basic-coverage" role="status">{t("Updating · showing the last saved report", "Aktualizuję · widoczny ostatni zapisany raport")}</p>}
        <Facts>
          <Fact id="metric-capacity" label={<button className="ui-open-row-button" onClick={onCapacity}>{t("Capacity for price", "Pojemność za cenę")} ›</button>}
            value={<span className="ui-figure" style={{ fontSize: "var(--fs-8)" }}>{capacity?.value != null && capacity.counts.current < 3 ? t("Preliminary", "Wstępne") : metricValue(capacity, t)}</span>} notes={<><FactNote>{metricPeriod(report.periods.capacity)} · {metricQuality(capacity, t)}</FactNote>
              <FactNote>{t("API-eq per $1", "API-eq za 1 USD")}</FactNote>
              <FactNote>{capacity ? `${capacity.counts.current} ${t("windows", "okien")} · ${capacity.counts.accounts} ${t("accounts", "kont")}` : t("No measurement", "Brak pomiaru")}</FactNote></>} />
          <Fact id="metric-speed" label={<button className="ui-open-row-button" onClick={onSpeed}>{t("Speed", "Szybkość")} ›</button>}
            value={<span className="ui-figure" style={{ fontSize: "var(--fs-8)" }}>{metricValue(speed, t)}</span>} notes={<><FactNote>{speed ? [speed.cohort.model, speed.cohort.mode].filter(Boolean).join(" · ") : t("No cohort", "Brak kohorty")} <HelpDot label={t("Full speed cohort", "Pełna kohorta szybkości")}>{metricCohort(speed, t)}</HelpDot></FactNote>
              <FactNote>{metricPeriod(report.periods.speed)} · {metricQuality(speed, t)}</FactNote>
              <FactNote>{t("First token", "Pierwszy token")}: {metricValue(ttft, t)} · {metricQuality(ttft, t)} <HelpDot label={t("First-token coverage", "Pokrycie czasu pierwszego tokenu")}>{ttft?.coverage.current == null ? t("No verified eligible-turn coverage", "Brak potwierdzonego pokrycia kwalifikowanych tur") : `${ttft.counts.current} ${t("measured turns", "zmierzonych tur")} · ${pct(ttft.coverage.current * 100, 1)}`}{" · "}{t("Client-reported turn time can include reasoning. This is separate from response-call coverage.", "Czas tury zgłoszony przez klienta może obejmować reasoning. Pokrycie jest odrębne od wywołań tempa odpowiedzi.")}</HelpDot></FactNote></>} />
          <Fact id="metric-changes" label={<button className="ui-open-row-button" onClick={openHistory}>{t("Changes", "Zmiany")} ›</button>}
            value={<span className="ui-figure" style={{ fontSize: "var(--fs-8)" }}>{metricChange(change, t)}</span>} notes={<><FactNote>{change ? metricLabel(change.metric, t) : t("No comparable period", "Brak porównywalnego okresu")}</FactNote>
              <FactNote>{change?.metric === "capacity" ? t("30 vs previous 30 complete days", "30 wobec poprzednich 30 pełnych dni") : t("7 vs previous 7 complete days", "7 wobec poprzednich 7 pełnych dni")}</FactNote></>} />
        </Facts>
        <p className="basic-coverage">{t("Local report", "Raport lokalny")} · {t("observations until", "obserwacje do")} {dayTime(report.reportAsOf)}{report.reconstruction ? ` · ${t("reconstruction", "rekonstrukcja")}` : ""}</p>
      </>}
    {history && scope && <MetricReportHistory key={`${scope.provider}:${scope.account}`} scope={scope} paused={paused} initialMetric={change?.metric ?? "capacity"}
      onClose={() => setHistory(false)} returnFocus={opener.current} onCapacity={onCapacity} onSpeed={onSpeed} />}
  </section>;
}

export function MetricReportHistoryEntry({ scopes, paused, metric, onCapacity, onSpeed }: {
  scopes: MetricReportScope[]; paused: boolean; metric: MetricName; onCapacity: () => void; onSpeed: () => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(null), [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const scope = scopes.find(item => item.account === selected) ?? scopes[0];
  return <div style={{ display: "flex", gap: "var(--s-5)", alignItems: "center", marginBottom: "var(--s-5)" }}>
    <ReportScope scopes={scopes} scope={scope} onChange={setSelected} />
    <GhostButton disabled={!scope} onClick={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setOpen(true); }}>{t("Report history", "Historia raportów")}</GhostButton>
    {open && scope && <MetricReportHistory key={`${scope.provider}:${scope.account}`} scope={scope} paused={paused} initialMetric={metric} returnFocus={opener.current}
      onClose={() => setOpen(false)} onCapacity={onCapacity} onSpeed={onSpeed} />}
  </div>;
}

export function MetricReportHistory({ scope, paused, initialMetric, onClose, returnFocus, onCapacity, onSpeed }: {
  scope: MetricReportScope; paused: boolean; initialMetric: MetricName; onClose: () => void; returnFocus: HTMLElement | null;
  onCapacity: () => void; onSpeed: () => void;
}) {
  const { t } = useI18n();
  const state = useAsync(signal => metricReportsApi.history(scope, signal), [scope.account, scope.provider]);
  const [chosen, setChosen] = useState<string | null>(null), [view, setView] = useState("then"), [metric, setMetric] = useState<MetricName>(initialMetric);
  const detailStart = useRef<HTMLElement>(null);
  const reports = [...state.data?.reports ?? []].sort((left, right) => right.reportAsOf.localeCompare(left.reportAsOf) || right.revision - left.revision);
  const anchor = reports.find(report => report.reportId === chosen) ?? reports.find(report => report.reportId === state.data?.latest) ?? reports[0];
  const latest = anchor && latestMetricCorrection(anchor, reports);
  const reportId = view === "latest" ? latest?.reportId : anchor?.reportId;
  const detail = useAsync(signal => reportId ? metricReportsApi.report(scope, reportId, signal) : Promise.resolve(null), [scope.account, scope.provider, reportId]);
  const report = reportId && detail.data?.report?.reportId === reportId ? detail.data.report : null;
  const publications = state.data?.publications ?? [];
  const publication = publications.find(item => item.reportId === reportId);
  const publishedAnchor = publications.some(item => item.reportId === anchor?.reportId);
  const pickReport = (id: string) => { setChosen(id); setView("then"); };
  const openSelectedReport = (id: string) => {
    pickReport(id);
    detailStart.current?.focus();
  };
  return <AccountPeriodDrawer title={t("Report history", "Historia raportów")} subtitle={scope.label} busy={false} onClose={onClose} returnFocus={returnFocus}
    className="ui-detail-drawer" closeLabel={t("Close report history", "Zamknij historię raportów")}>
    {paused && <p className="mono" role="status">{t("Background work paused · browsing saved reports", "Praca w tle wstrzymana · przeglądasz zapisane raporty")}</p>}
    {state.error && <ErrorState message={state.error} onRetry={state.reload} />}
    {state.loading && !state.data ? <LoadingCard label={t("Loading report history", "Wczytuję historię raportów")} />
      : !reports.length ? !state.error && <EmptyState title={t("No saved reports", "Brak zapisanych raportów")}
        detail={t("The history starts when a report is saved. Opening this view does not start preparation or publish a report.", "Historia zaczyna się po zapisaniu raportu. Otwarcie widoku nie uruchamia przygotowania ani publikacji.")} />
      : <>
        <section><h3>{t("Measurement timeline", "Historia pomiarów")}</h3>
          <Tabs value={metric} onChange={setMetric} options={(["capacity", "throughput", "ttft"] as const).map(value => ({ value, label: metricLabel(value, t) }))} />
          {state.data?.history?.version === 1 && <MetricHistoryChart history={state.data.history} reports={reports} metric={metric} selected={reportId} published={new Set(publications.map(item => item.reportId))} onPick={openSelectedReport} />}
        </section>
        <section ref={detailStart} tabIndex={-1} aria-label={t("Selected report", "Wybrany raport")}><h3>{t("Selected report", "Wybrany raport")}</h3><Tabs value={view} onChange={setView} options={[
          { value: "then", label: publishedAnchor ? t("Published then", "Opublikowane wtedy") : t("Prepared then", "Przygotowane wtedy") },
          { value: "latest", label: t("Latest correction of this period", "Najnowsza korekta tego okresu") },
        ]} /></section>
        {detail.error && <ErrorState message={detail.error} onRetry={detail.reload} />}
        {detail.loading && !report ? <LoadingCard label={t("Loading immutable report", "Wczytuję niezmienny raport")} />
          : report ? <>
            <Facts>
              <Fact label={t("Historical edition", "Wydanie historyczne")} value={`#${report.revision}`} notes={<FactNote>{report.reconstruction ? t("Reconstruction", "Rekonstrukcja") : t("Saved result", "Zapisany wynik")}</FactNote>} />
              <Fact label={t("Observation end", "Koniec obserwacji")} value={report.reportAsOf.slice(0, 10)} notes={<FactNote>{t("UTC · not a live reading", "UTC · to nie odczyt na żywo")}</FactNote>} />
              <Fact label={t("Prepared", "Przygotowano")} value={report.generatedAt.slice(0, 10)} notes={<FactNote>{dayTime(report.generatedAt)}</FactNote>} />
              <Fact label={t("Publication", "Publikacja")} value={publication ? dayTime(publication.publishedAt) : t("Not confirmed", "Nie potwierdzono")}
                notes={<FactNote>{t("Separate from local preparation", "Oddzielnie od lokalnego przygotowania")}</FactNote>} />
            </Facts>
            <section><h3>{t("Measurement", "Pomiar")}</h3>
              <MetricReportDetail report={report} metric={metric} />
              <GhostButton onClick={() => { onClose(); if (metric === "capacity") onCapacity(); else onSpeed(); }}>{metric === "capacity" ? t("Open Capacity", "Otwórz Pojemność") : t("Open Speed", "Otwórz Szybkość")}</GhostButton>
            </section>
            <section><h3>{t("Edition and evidence", "Wydanie i dowód")}</h3>
              <p>{report.correctionReason ? <>{metricReason(report.correctionReason, t)} <HelpDot label={t("Correction reference", "Oznaczenie korekty")}>{report.correctionReason}</HelpDot></> : t("Original edition", "Pierwotne wydanie")}{report.supersedes && report.changedMetrics.length > 0 ? ` · ${report.changedMetrics.map(item => metricLabel(item, t)).join(", ")}` : ""}</p>
              {report.supersedes && report.changedMetrics.map(name => {
                const prior = reports.find(item => item.reportId === report.supersedes)?.metrics.find(item => item.metric === name);
                const corrected = report.metrics.find(item => item.metric === name);
                return <p key={name}>{metricLabel(name, t)}: {metricValue(prior, t)} → {metricValue(corrected, t)}</p>;
              })}
              {report.supersedes && <GhostButton disabled={!reports.some(item => item.reportId === report.supersedes)} onClick={() => pickReport(report.supersedes!)}>{t("Previous edition", "Poprzednie wydanie")}</GhostButton>}
              <p className="mono">{t("Method", "Metoda")}: {report.methodVersion} · {t("Report", "Raport")}: {report.reportId}</p>
              <p className="mono">{t("Content hash", "Hash treści")}: <span title={report.contentHash}>{report.contentHash.slice(0, 12)}</span> · {t("Evidence hash", "Hash dowodu")}: <span title={report.evidenceHash}>{report.evidenceHash.slice(0, 12)}</span> · <span title={report.appCommit}>{report.appCommit.slice(0, 12)}</span></p>
              <a className="ui-open-row-button" href={`/api/metric-report?${new URLSearchParams({ account: scope.account, provider: scope.provider, reportId: report.reportId })}`} target="_blank" rel="noreferrer">{t("Immutable report JSON", "JSON niezmiennego raportu")} ›</a>
            </section>
          </> : !detail.error && <EmptyState title={t("This edition is unavailable", "To wydanie jest niedostępne")} />}
        <section><h3>{t("All report revisions", "Wszystkie rewizje raportów")}</h3>
          <Table tableId="metric-report-history"><thead><TableRow header><Th>{t("Period", "Okres")}</Th><Th>{t("Result", "Wynik")}</Th><Th>{t("Revision", "Rewizja")}</Th><Th>{t("State", "Stan")}</Th></TableRow></thead>
            <tbody>{reports.map(item => <TableRow key={item.reportId} className={`ui-open-row${item.reportId === reportId ? " is-selected" : ""}`} onClick={() => openSelectedReport(item.reportId)}>
              <Td><button className="ui-open-row-button" onClick={event => { event.stopPropagation(); openSelectedReport(item.reportId); }}>{metricPeriod(metric === "capacity" ? item.periods.capacity : item.periods.speed)} ›</button></Td>
              <Td mono>{metricValue(item.metrics.find(value => value.metric === metric), t)}</Td>
              <Td mono>{item.revision}{item.supersedes ? ` · ${t("correction", "korekta")}` : ""}</Td>
              <Td>{publications.some(p => p.reportId === item.reportId) ? t("Published", "Opublikowane") : item.reconstruction ? t("Reconstruction", "Rekonstrukcja") : t("Prepared locally", "Przygotowane lokalnie")}</Td>
            </TableRow>)}</tbody></Table>
        </section>
      </>}
  </AccountPeriodDrawer>;
}

function MetricReportDetail({ report, metric }: { report: MetricReport; metric: MetricName }) {
  const { t } = useI18n();
  const result = report.metrics.find(item => item.metric === metric);
  const period = metric === "capacity" ? report.periods.capacity : report.periods.speed;
  const previous = metric === "capacity" ? report.periods.previousCapacity : report.periods.previousSpeed;
  const coverage = (value: number | null | undefined) => value == null ? t("Unknown coverage", "Nieznane pokrycie") : pct(value * 100, 1);
  return <>
    <Facts><Fact label={metricLabel(metric, t)} value={metricValue(result, t)} notes={<FactNote>{metricQuality(result, t)}{result?.preparation === "preparing" ? ` · ${t("Updating", "Aktualizuję")}` : ""}</FactNote>} />
      <Fact label={t("Previous period", "Poprzedni okres")} value={result ? metricValue({ ...result, value: result.previous }, t) : t("No measurement", "Brak pomiaru")} />
      <Fact label={t("Change", "Zmiana")} value={metricChange(result, t)} />
      {metric === "ttft" && <Fact label="P90" value={result ? metricValue({ ...result, value: result.p90 }, t) : t("No measurement", "Brak pomiaru")} />}
    </Facts>
    <p>{metricPeriod(period)} · {t("previous", "poprzednio")}: {metricPeriod(previous)} <HelpDot label={t("Period boundaries", "Granice okresu")}>{t("UTC intervals include the start and exclude the end. These are the immutable report's observation periods.", "Przedziały UTC obejmują początek i wykluczają koniec. To okresy obserwacji niezmiennego raportu.")}</HelpDot></p>
    <p>{metricCohort(result, t)}</p>
    <p>{t("Sample", "Próba")}: {result?.counts.current ?? t("Unknown", "Nieznana")} · {t("previous", "poprzednio")}: {result?.counts.previous ?? t("Unknown", "Nieznana")} · {t("accounts", "konta")}: {result?.counts.accounts ?? t("Unknown", "Nieznane")}</p>
    <p>{t("Coverage", "Pokrycie")}: {coverage(result?.coverage.current)} · {t("previous", "poprzednio")}: {coverage(result?.coverage.previous)}</p>
    {result && <MetricEvidence result={result} />}
  </>;
}

function MetricEvidence({ result }: { result: MetricResult }) {
  const { t } = useI18n();
  return <>
    <p>{t("Basis", "Podstawa")}: {result.basis} · {result.cohort.timing}</p>
    {result.metric === "capacity" && <p>{t("Dated price basis", "Datowana podstawa ceny")}: {result.priceBasis ?? t("No price", "Brak ceny")} · {t("Rate card", "Cennik")}: {result.rateCardVersion ?? t("Unknown", "Nieznany")}</p>}
    {result.price && <p>{t("Plan price", "Cena planu")}: {result.price.monthlyUsd} {result.price.currency}/{t("month", "miesiąc")}
      {` · ${t("effective from", "obowiązuje od")}: ${result.price.effectiveFrom ?? t("Unknown date", "Nieznana data")}`}
      {` · ${t("Source", "Źródło")}: ${result.price.source ?? t("Not supplied", "Nie podano")}`}</p>}
    {!!result.modelMix?.length && <p>{t("Model mix by tokens", "Udział modeli w tokenach")}: {result.modelMix.map(item => `${item.model}: ${pct(item.share * 100, 1)}`).join(" · ")}</p>}
    {!!result.exclusions && Object.keys(result.exclusions).length > 0 && <p>{t("Excluded windows", "Wykluczone okna")}: {Object.entries(result.exclusions).map(([reason, count]) => <span key={reason}>{metricReason(reason, t)}: {count} <HelpDot label={t("Exclusion reference", "Oznaczenie wykluczenia")}>{reason}</HelpDot>{" · "}</span>)}</p>}
    {result.metric === "ttft" && <p>{t("Client-reported turn timing may include reasoning; it does not guarantee time to the first visible word. Its coverage uses eligible turns, independently of throughput calls.", "Czas tury zgłoszony przez klienta może obejmować reasoning; nie gwarantuje czasu do pierwszego widocznego słowa. Pokrycie dotyczy kwalifikowanych tur, niezależnie od wywołań tempa odpowiedzi.")}</p>}
    {result.reasons.length > 0 && <p>{t("Limitations and exclusions", "Ograniczenia i wykluczenia")}: {result.reasons.map(reason => <span key={reason}>{metricReason(reason, t)} <HelpDot label={t("Limitation reference", "Oznaczenie ograniczenia")}>{reason}</HelpDot>{" · "}</span>)}</p>}
  </>;
}
