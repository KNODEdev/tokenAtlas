import { useMemo } from "react";
import { ProbeShape } from "../../components/CycleRail";
import { productName } from "../../components/SubscriptionCards";
import { WindowChart } from "../../components/WindowStatusCard";
import { Bar, EmptyState, ErrorState, GhostButton, HelpDot, LoadingCard, Pill, type Tone } from "../../components/ui";
import { dayMonth, dayTime, pct, relativeTime } from "../../lib/format";
import { useI18n, type MessageTranslator } from "../../lib/i18n";
import { planText } from "../../lib/no-plan";
import { usePrivacy } from "../../lib/privacy";
import { providerColor, subscriptionName, type RosterCard } from "../../lib/roster";
import { cardTitles, closedWindowEnd, headlineWindows, limitOutlook, nearLimits, splitSilent, type LimitOutlook, type LimitVerdict } from "../../lib/simple-view";
import { subscriptionPlan } from "../../lib/subscription-plan";
import { buildWindowInsights } from "../../lib/window-insights";
import type { RailWindow } from "../../lib/windows";
import { Claim, SimplePage, type SimplePageShell } from "./SimplePage";

const DAY_MS = 86_400_000, PREVIOUS = 6;
const VERDICT_TONE: Record<LimitVerdict, Tone> = { out: "crit", short: "crit", tight: "warn", enough: "ok" };
const verdictLabel = (verdict: LimitVerdict, t: MessageTranslator) => verdict === "out" ? t("Used up", "Wyczerpany")
  : verdict === "short" ? t("Will run out", "Zabraknie") : verdict === "tight" ? t("Just enough", "Na styk") : t("Enough", "Wystarczy");

/** "czw. 14:00", with the date once the weekday alone would be ambiguous. */
function moment(iso: string, locale: string, now: number): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  return `${day}${Math.abs(date.getTime() - now) < 6 * DAY_MS ? "" : ` ${dayMonth(iso)}`} ${time}`;
}
/** "Claude" of "Anthropic / Claude": the company adds nothing beside the plan's name. */
const shortProduct = (vendor: string) => productName(vendor).split(" / ").at(-1)!;
const windowRange = (window: RailWindow, locale: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).formatRange(new Date(window.startIso!), new Date(window.resetIso!));
function span(hours: number, t: MessageTranslator): string {
  if (hours < 1) return t("less than an hour", "niecałą godzinę");
  const count = Math.round(hours < 48 ? hours : hours / 24);
  return hours < 48 ? `${count} h` : t("{0} days", `${count} dni`, [count]);
}

/**
 * Overview of the simple view: does each subscription's limit last until its reset, how this window went, and how the
 * previous ones did. Cards, windows and the course chart are the advanced view's own.
 */
export function SimpleOverview({ shell, cards, account, windows, windowHours, activeKey, loading, error, onRetry, onSelect, onWindow, onCurrent, onHistory, onSources, onAccess }: {
  shell: SimplePageShell; cards: RosterCard[]; account: string; windows: RailWindow[]; windowHours: number | null; activeKey: string | null;
  loading: { cards: boolean; windows: boolean }; error: string | null; onRetry: () => void;
  onSelect: (id: string) => void; onWindow: (window: RailWindow) => void; onCurrent: () => void;
  onHistory: () => void; onSources: () => void; onAccess: () => void;
}) {
  const { t } = useI18n();
  const now = Date.now(), hidden = usePrivacy();
  const titles = cardTitles(cards, card => shortProduct(card.vendor), card => planText(subscriptionPlan(card.vendor, card.plan) ?? card.plan)?.replace(" · ", " ") ?? null, hidden);
  const card = cards.find(item => item.id === account) ?? null;
  const { shown, silent } = splitSilent(cards, account, now), tiles = shown.length + (silent.length ? 1 : 0);
  const silentProducts = [...new Set(silent.map(item => shortProduct(item.vendor)))]
    .map(name => `${name} ${silent.filter(item => shortProduct(item.vendor) === name).length}`).join(" · ");
  return <SimplePage {...shell}>
    {error && <ErrorState message={error} onRetry={onRetry} />}
    {!cards.length ? loading.cards ? <LoadingCard label={t("Loading subscriptions…", "Wczytywanie subskrypcji…")} height={140} shape="kpi" />
      : !error && <EmptyState title={t("No connected subscription yet", "Brak podłączonej subskrypcji")}
        detail={t("Limits appear once tokenAtlas may read them.", "Limity pojawią się, gdy tokenAtlas będzie mógł je odczytać.")}
        action={<GhostButton onClick={onAccess}>{t("Choose sources", "Wybierz źródła")}</GhostButton>} />
    : <div className="simple-cards" data-columns={tiles === 4 || tiles > 6 ? 4 : 3}>{shown.map(item => <SubscriptionTile key={item.id} card={item} title={titles.get(item.id)!.title} now={now}
        selected={item.id === account} onSelect={() => onSelect(item.id)} onSources={onSources} />)}
      {silent.length > 0 && <article className="simple-card">
        <div className="simple-card-head"><strong>{t("No limit reading ({0})", `Bez odczytu limitu (${silent.length})`, [silent.length])}</strong></div>
        <span className="simple-card-note">{silentProducts}</span>
        <button type="button" className="simple-link" onClick={onSources}>{t("Check the sources ›", "Sprawdź źródła ›")}</button>
      </article>}</div>}
    {card && <WindowSection card={card} names={titles.get(card.id)!} windows={windows} windowHours={windowHours} activeKey={activeKey} loading={loading.windows} now={now}
      onWindow={onWindow} onCurrent={onCurrent} onHistory={onHistory} />}
  </SimplePage>;
}

function SubscriptionTile({ card, title, selected, now, onSelect, onSources }: {
  card: RosterCard; title: string; selected: boolean; now: number; onSelect: () => void; onSources: () => void;
}) {
  const { t, locale } = useI18n();
  const outlook = limitOutlook(card, now);
  const known = outlook.used !== null && outlook.pending !== "reset";
  const mark = outlook.estimated ? "≈ " : "";
  return <article className="simple-card" data-selected={selected ? "" : undefined} data-risk={outlook.verdict === "out" || outlook.verdict === "short" ? "" : undefined}>
    <div className="simple-card-head">
      <span className="simple-dot" style={{ background: providerColor(card.vendor) }} />
      <button type="button" className="simple-card-pick" aria-pressed={selected} title={`${title} · ${subscriptionName(card)}`} onClick={onSelect}>{title}</button>
      {outlook.verdict && <Pill tone={VERDICT_TONE[outlook.verdict]}>{verdictLabel(outlook.verdict, t)}</Pill>}
    </div>
    {known ? <>
      <div className="simple-card-left"><span className="ui-figure">{mark}{pct(Math.max(0, 100 - outlook.used!))}</span>{t("left", "zostało")}</div>
      <div className="simple-card-meter" title={card.elapsedPercent == null ? undefined
        : t("{0} used, {1} of the window's time gone", `${pct(outlook.used)} zużyte, minęło ${pct(card.elapsedPercent)} czasu okna`, [pct(outlook.used), pct(card.elapsedPercent)])}>
        <Bar value={outlook.used!} color={providerColor(card.vendor)} />
        {card.elapsedPercent != null && <i style={{ left: `${Math.max(0, Math.min(100, card.elapsedPercent))}%` }} />}
      </div>
      <span className="simple-card-note">{card.resetIso ? <time dateTime={card.resetIso} title={dayTime(card.resetIso)}>reset {moment(card.resetIso, locale, now)}</time>
        : t("Reset not provided", "Brak daty resetu")}{outlook.pending === "stale" && card.readAt ? ` · ${t("reading {0}", `odczyt ${relativeTime(card.readAt)}`, [relativeTime(card.readAt)])}` : ""}</span>
      {nearLimits(card).map(limit => <span key={limit.label} className="simple-card-note is-warn">{t("{0} limit: {1} used", `limit ${limit.label}: zużyte ${pct(limit.used)}`, [limit.label, pct(limit.used)])}</span>)}
    </> : <>
      <span className="simple-card-note">{outlook.pending === "reset" ? t("After the reset, waiting for a reading", "Po resecie, czekam na odczyt") : card.emptyReason ?? t("No reading", "Brak odczytu")}</span>
      <button type="button" className="simple-link" onClick={onSources}>{t("Check the source ›", "Sprawdź źródło ›")}</button>
    </>}
  </article>;
}

/** The current window's conclusion: the forecast in words, or why there is none. */
function liveClaim(name: string, card: RosterCard, outlook: LimitOutlook, locale: string, now: number, t: MessageTranslator): { title: string; detail: string } {
  const reset = card.resetIso ? t("Reset: {0}.", `Reset: ${moment(card.resetIso, locale, now)}.`, [moment(card.resetIso, locale, now)]) : "";
  const used = outlook.used === null ? "" : t("{0} used so far.", `Zużyte dotąd: ${pct(outlook.used)}.`, [pct(outlook.used)]);
  const pace = outlook.projected === null ? "" : pct(outlook.projected);
  const atReset = t("At this pace about {0} by the reset.", `Przy tym tempie do resetu zużyjesz ok. ${pace}.`, [pace]);
  const until = outlook.exhaustionIso ? moment(outlook.exhaustionIso, locale, now) : null;
  switch (outlook.verdict) {
    case "out": return { title: t("{0}: the limit is used up", `${name}: limit się skończył`, [name]), detail: reset };
    case "short": return { title: t("{0} runs out before the reset", `${name} skończy się przed resetem`, [name]),
      detail: `${until ? t("At this pace the limit lasts until about {0}.", `Przy tym tempie limit skończy się ok. ${until}.`, [until]) : atReset} ${reset}` };
    case "tight": return { title: t("{0} just lasts until the reset", `${name} wystarczy na styk`, [name]), detail: `${atReset} ${reset}` };
    case "enough": return { title: t("{0} lasts until the reset", `${name} wystarczy do resetu`, [name]), detail: `${atReset} ${reset}` };
  }
  switch (outlook.pending) {
    case "stale": return { title: t("{0}: the last reading is too old for a forecast", `${name}: odczyt za stary na prognozę`, [name]), detail: `${used} ${reset}` };
    case "early": return { title: t("{0}: too early for a forecast", `${name}: za wcześnie na prognozę`, [name]), detail: `${used} ${reset}` };
    case "reset": return { title: t("{0}: a new window has started", `${name}: zaczęło się nowe okno`, [name]), detail: t("The first reading after the reset has not arrived yet.", "Nie ma jeszcze pierwszego odczytu po resecie.") };
    default: return { title: t("{0}: no limit reading", `${name}: brak odczytu limitu`, [name]), detail: card.probe?.line ?? card.emptyReason ?? "" };
  }
}
function closedClaim(window: RailWindow, title: string, locale: string, t: MessageTranslator): { title: string; detail: string } {
  const end = closedWindowEnd(window), range = windowRange(window, locale);
  const detail = t("{0}, window {1}.", `${title}, okno ${range}.`, [title, range]);
  if (end.kind === "unknown") return { title: t("No readings of this window", "Brak odczytów tego okna"), detail };
  if (end.kind === "full") {
    const before = end.hoursBeforeReset === null ? null : span(end.hoursBeforeReset, t);
    return { title: before ? t("The limit ran out {0} before the reset", `Limit skończył się ${before} przed resetem`, [before]) : t("The limit ran out", "Limit się skończył"), detail };
  }
  const left = `${window.percentBasis === "measured" ? "" : "≈ "}${pct(end.percent)}`;
  return { title: end.atMost ? t("At most {0} was left unused", `Niewykorzystane zostało najwyżej ${left}`, [left]) : t("{0} was left unused", `Niewykorzystane zostało ${left}`, [left]), detail };
}

function WindowSection({ card, names, windows, windowHours, activeKey, loading, now, onWindow, onCurrent, onHistory }: {
  card: RosterCard; names: { title: string; short: string }; windows: RailWindow[]; windowHours: number | null; activeKey: string | null; loading: boolean; now: number;
  onWindow: (window: RailWindow) => void; onCurrent: () => void; onHistory: () => void;
}) {
  const { t, locale } = useI18n();
  const rows = useMemo(() => headlineWindows(windows, windowHours), [windows, windowHours]);
  const current = rows.find(row => row.isCurrent && Date.parse(row.resetIso!) > now) ?? null;
  const picked = rows.find(row => row.key === activeKey && row !== current && !row.isCurrent) ?? null;
  const shown = picked ?? current;
  const outlook = limitOutlook(card, now);
  const claim = picked ? closedClaim(picked, names.title, locale, t) : liveClaim(names.short, card, outlook, locale, now, t);
  const insight = useMemo(() => {
    if (!shown) return null;
    const found = buildWindowInsights([...windows], now, shown.key).find(item => !item.isSublimit && item.current.windowKey === shown.key) ?? null;
    // One forecast on the page: the current pace, the same one the card's verdict reads.
    return found && { ...found, forecastPercent: null, typicalAtElapsed: null };
  // `now` moves every render; the course changes only with its windows.
  }, [windows, shown?.key]);
  const previous = rows.filter(row => row !== current && !row.isCurrent).slice(0, PREVIOUS);
  const tiles = [...(current ? [current] : []), ...previous];
  return <>
    <section aria-label={t("Window course", "Przebieg okna")}>
      <Claim title={claim.title} detail={claim.detail}
        help={!picked && outlook.projected !== null && <HelpDot label={t("Where the forecast comes from", "Skąd ta prognoza")}>{t("The use so far in this window, continued at the same pace until the reset. Below 90% it is enough, from 90% just enough, from 100% it will run out.",
          "Dotychczasowe zużycie w tym oknie, przedłużone w tym samym tempie do resetu. Poniżej 90%: wystarczy, od 90%: na styk, od 100%: zabraknie.")}</HelpDot>}
        action={picked && <GhostButton onClick={onCurrent}>{t("Back to the current window", "Wróć do bieżącego")}</GhostButton>} />
      {shown ? <Course window={shown} live={shown === current} card={card} outlook={outlook} insight={insight} />
        : loading ? <LoadingCard label={t("Loading the window's course", "Wczytywanie przebiegu okna")} height={330} /> : null}
    </section>
    {tiles.length > 0 && <section aria-label={t("Previous windows", "Poprzednie okna")}>
      <div className="simple-head"><h3>{t("Previous windows", "Poprzednie okna")}</h3>
        <button type="button" className="simple-link" onClick={onHistory}>{t("Whole history ›", "Cała historia ›")}</button></div>
      <div className="simple-windows">{tiles.map(row => <button key={row.key} type="button" className="rail-row" aria-pressed={row === shown}
        title={row.note ?? undefined} onClick={() => row === current ? onCurrent() : onWindow(row)}>
        <div className="rail-row-head"><span className="rail-row-label">{row === current ? t("now", "teraz") : windowRange(row, locale)}</span>
          <span className="rail-row-pct" style={{ color: row.usedPercent == null ? "var(--faint)" : row.usedPercent >= 99.5 ? "var(--crit)" : undefined }}>
            {row.usedPercent == null ? "—" : `${row.percentBasis === "measured" ? "" : "≈"}${pct(row === current ? outlook.used ?? row.usedPercent : row.usedPercent)}`}</span></div>
        <ProbeShape window={row} color="var(--accent)" active={row === shown} />
      </button>)}</div>
    </section>}
  </>;
}

/** The window's course in percent, with the daily rise of the meter under it. */
function Course({ window, live, card, outlook, insight }: {
  window: RailWindow; live: boolean; card: RosterCard; outlook: LimitOutlook; insight: ReturnType<typeof buildWindowInsights>[number] | null;
}) {
  const { t } = useI18n();
  const startMs = Date.parse(window.startIso!), endMs = Date.parse(window.resetIso!), spanMs = endMs - startMs;
  const used = live ? outlook.used ?? window.usedPercent : window.usedPercent;
  const readAt = Date.parse((live ? card.readAt : null) ?? window.sampledAtIso ?? "");
  const t100 = Number.isFinite(readAt) ? (readAt - startMs) / spanMs * 100 : window.shape?.at(-1)?.t ?? window.elapsedPercent ?? 0;
  if (!(spanMs > 0) || (window.shape?.length ?? 0) < 2 && !(live && used != null))
    return <EmptyState title={t("No readings of this window's course", "Brak odczytów z przebiegu tego okna")} />;
  return <WindowChart startMs={startMs} spanMs={spanMs} endMs={endMs} active={live} insight={insight}
    reading={{ t: Math.max(0, Math.min(100, t100)), pct: used ?? 0 }} linearEnd={live ? outlook.projected : null} exhaustionIso={live ? outlook.exhaustionIso : null}
    tokensByDay={new Map()} units={{ options: ["pct"], input: { startMs, spanMs, blocks: null, usedPercent: used ?? null, atLimit: null, creditFunded: null, windowTokens: null } }} />;
}
