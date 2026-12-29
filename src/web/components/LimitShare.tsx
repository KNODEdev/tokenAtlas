import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { CodexComparisonWindow } from "../../shared/codex-accounting";
import { isCodexWindowMinutes } from "../../shared/codex-counters";
import { sameReset, windowActiveAt } from "../../shared/window-activity";
import { CURRENT_REFERENCE_MIN, estimateLimitShare, localSample, splitLimitShare, type LimitShares, type PartialAccount } from "../../shared/limit-shares";
import { api, ApiError, refreshApiData } from "../lib/api";
import { useI18n, type I18nValue } from "../lib/i18n";
import { usePrivacy } from "../lib/privacy";
import { subscriptionNameLookup, type RosterCard } from "../lib/roster";
import { useAsync, type AsyncState } from "../lib/useAsync";
import type { RailAccount } from "./AccountPeriodGroups";
import { Dropdown, Field, GhostButton, HelpBlock, HelpDot } from "./ui";
import "./LimitShare.css";

const ShareContext = createContext<{ state: AsyncState<LimitShares>; name: (id: string) => string } | null>(null);

/** One small read for the whole rail, Settings and the visible windows. */
export function LimitShareProvider({ cards, children }: { cards: RosterCard[]; children: ReactNode }) {
  const state = useAsync(signal => api.limitShares(signal), [], true);
  const name = useMemo(() => subscriptionNameLookup(cards), [cards]);
  return <ShareContext.Provider value={{ state, name }}>{children}</ShareContext.Provider>;
}

type Props = {
  account: string;
  provider?: string;
  minutes?: number;
  counter?: string;
  reset?: string | null;
  start?: string | null;
  cycle?: CodexComparisonWindow;
  className?: string;
};

export function cardShareProps(card: RosterCard) {
  return { account: card.id, provider: card.group, reset: card.resetIso,
    minutes: card.live?.window_minutes ?? card.model?.series.window_minutes ?? 10080 };
}

export function CardLimitShare({ card, className }: { card: RosterCard; className?: string }) {
  const read = useShareReader();
  const view = card.usedPercent == null || card.vendor === "all" ? null : read(cardShareProps(card));
  return view && <span className={className} title={view.title}>{view.text}</span>;
}

/** Only a selected historical Overview window can need a sample outside the rail's recent pair. */
export function useWindowShare(props: Props | null, used?: number | null) {
  const read = useShareReader();
  const view = props && read(props);
  const start = props?.start;
  const meter = view?.meter;
  const day = !view?.sample && start && Number.isFinite(Date.parse(start)) && (meter?.references.length || meter?.monitoring?.length)
    ? new Date(start).toISOString().slice(0, 10) : null;
  const minutes = meter?.minutes;
  const state = useAsync(signal => day && minutes && isCodexWindowMinutes(minutes)
    ? api.capacityCycles({ since: day, until: day, window_minutes: minutes }, signal) : Promise.resolve(null), [day, minutes]);
  let selected = view;
  if (day && start && meter && props) {
    const { account, provider, counter } = meter;
    const row = state.data?.accounts.find(r => r.account === account && r.provider === provider && (provider === "codex" || r.counter === counter));
    const cycle = !state.error && row && !row.stale && !row.preparing && !row.error
      ? row.windows.find(w => Date.parse(w.cycle_start ?? w.start) === Date.parse(start)) : undefined;
    if (cycle) selected = read({ ...props, cycle });
  }
  // The live meter and the paired sample can refresh separately.
  return selected?.sample && used !== undefined && selected.sample.used !== used ? null : selected;
}

export function useShareReader() {
  const ctx = useContext(ShareContext);
  const i18n = useI18n();
  const privacy = usePrivacy();
  return (props: Props) => !ctx?.state.data || ctx.state.error ? null
    : shareView(props, ctx.state.data, i18n, privacy ? null : ctx.name);
}

function shareView({ account, provider, minutes, counter, reset, start, cycle }: Props, data: LimitShares,
  { t, locale }: I18nValue, name: ((id: string) => string) | null) {
  const rule = data.rules.find(r => r.account === account.toLowerCase() && (!provider || r.provider === provider));
  if (!rule) return null;
  const matching = data.meters.filter(m => m.provider === rule.provider && m.account === rule.account
    && m.minutes === (cycle?.window_minutes ?? minutes) && (!counter || rule.provider === "codex" || m.counter === counter));
  const meter = matching.length === 1 ? matching[0] : null;
  const sample = cycle ? localSample(cycle, data, meter?.monitoring) : meter?.recent.find(s =>
    start ? Date.parse(s.start) === Date.parse(start) : sameReset(s.reset, reset ?? null) && windowActiveAt(s, Date.now()));
  const estimate = sample && meter ? estimateLimitShare(sample, meter.references) : null;
  const label = t("Mine", "Moje");
  const unavailable = !rule.reference ? t("Choose a reference account in Settings → Accounts.", "Wybierz konto referencyjne w Ustawienia → Konta.")
    : !estimate ? t("No matching published window.", "Brak gotowego wyniku dla tego okna.")
    : estimate.reason === "traffic" ? t("No priced traffic on this computer.", "Brak wycenionego ruchu na tym komputerze.")
    : estimate.reason === "conflict" ? t("The estimate exceeds the account reading. Check the reference.", "Szacunek przekracza odczyt konta. Sprawdź wzorzec.")
    : t("No comparable reference for this plan and counter.", "Brak zgodnego pomiaru dla tego planu i licznika.");
  if (!sample || !estimate || estimate.reason || (!rule.reference && !sample.monitored_empty))
    return { rule, meter, sample, text: label + " —", title: unavailable, split: null };
  const date = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  if (!estimate.reference) {
    const parts = splitLimitShare(sample, estimate);
    const title = t("Monitoring recorded no calls on this computer through the last reading. All recorded usage is shown as other usage.",
      "Do ostatniego odczytu monitoring nie zarejestrował wywołań na tym komputerze. Całe odczytane zużycie przypisujemy innym.");
    return { rule, meter, sample, text: label + " 0%", title: title + "\n" + date(sample.through),
      split: parts && { ...parts, above: false, full: null, reference: null } };
  }
  // An estimate above the reading means practically all of it is mine. The tooltip keeps the raw figure.
  const above = estimate.percent > sample.used;
  const percent = above ? sample.used : estimate.percent;
  const mine = estimatedPercent(percent, locale);
  const money = (n: number) => n.toLocaleString(locale, { style: "currency", currency: "USD" });
  const ref = estimate.reference;
  const title = [
    t("Estimated share of the full limit used on this computer.", "Szacowany udział tego komputera w całym limicie."),
    [rule.reference && name?.(rule.reference), date(ref.from) + " → " + date(ref.through), ref.points + "%"].filter(Boolean).join(" · "),
    [t("API equivalent", "Wartość API"), money(sample.local!) + " / " + money(ref.full), date(sample.through)].join(" · "),
    sample.uncertain_end && t("Reset time uncertain. Only traffic through the last matched reading is included.",
      "Czas resetu jest niepewny. Uwzględniamy ruch do ostatniego zgodnego odczytu."),
    above && t("The reference gives {0}, above the account reading. The whole reading is shown.",
      `Według wzorca wychodzi ${estimatedPercent(estimate.percent, locale)}, więcej niż odczyt konta. Pokazujemy cały odczyt.`, [estimatedPercent(estimate.percent, locale)]),
    estimate.incomplete && t("Only priced traffic is included.", "Tylko wyceniony ruch. Część wywołań nie ma ceny."),
  ].filter(Boolean).join("\n");
  const parts = splitLimitShare(sample, { ...estimate, percent });
  const split = parts ? {
    full: ref.full, above, ...parts,
    reference: [rule.reference && name?.(rule.reference), (ref.points === 100 ? "" : ref.points + "% → ") + "100% ≈ " + money(ref.full) + " API-eq"].filter(Boolean).join(" · "),
  } : null;
  return { rule, meter, sample, text: label + " " + mine, title, split };
}

export function estimatedPercent(n: number, locale: string, exact = false) {
  if (exact) return n.toLocaleString(locale, { maximumFractionDigits: 1 }) + "%";
  return (n > 0 && n < 0.1 ? "< " + (0.1).toLocaleString(locale)
    : "≈ " + n.toLocaleString(locale, { maximumFractionDigits: 1 })) + "%";
}

export type ShareView = NonNullable<ReturnType<typeof shareView>>;

/** Match both publications before drawing a course against the selected reference. */
export function useShareCourse(view: ShareView | null | undefined) {
  // Above the reading, the converted course would contradict the capped share.
  const sample = view?.split?.full && !view.split.above ? view.sample : null, meter = view?.meter;
  const { data, error } = useAsync(signal => sample && meter
    ? api.limitShareCourse({ provider: meter.provider, account: meter.account, counter: meter.counter, course: sample.id }, signal)
    : Promise.resolve(null), [meter?.provider, meter?.account, meter?.counter, sample?.id, sample?.through, sample?.local], true);
  if (error || !data || !sample || !view?.split?.full || data.id !== sample.id || data.plan !== sample.plan || data.start !== sample.start
    || data.reset !== sample.reset || data.end !== sample.end || data.through !== sample.through
    || data.used !== sample.used || data.local !== sample.local) return [];
  const full = view.split.full;
  return data.course.map(([ms, amount]) => ({ ms, pct: amount / full * 100 }));
}

export function LimitShare(props: Props) {
  const view = useWindowShare(props);
  return view && <span className={props.className} title={view.title}>{view.text}</span>;
}

export function WindowShareChart({ view }: { view: ShareView }) {
  const { t, locale } = useI18n();
  const { split } = view;
  if (!split) return null;
  return <section className="window-share-chart mono" aria-label={t("My share of the limit", "Mój udział w limicie")} title={view.title}>
    <div className="window-share-key">
      <strong className="limit-share-text"><i className="limit-share-mine" />{view.text}</strong>
      <span><i className="limit-share-other" />{t("Other usage", "Pozostałe zużycie")} {estimatedPercent(split.other, locale, split.full === null)}</span>
      <span><i className="limit-share-unused" />{t("Unused", "Wolne")} {split.unused.toLocaleString(locale, { maximumFractionDigits: 1 })}%</span>
    </div>
    <div className="limit-share-plot"><ShareBar split={split} /></div>
  </section>;
}

/** Every width is measured against the full track, including on the compact rail. */
export function ShareBar({ split }: { split: NonNullable<ShareView["split"]> }) {
  const { t, locale } = useI18n();
  const summary = [
    t("My share of the limit", "Mój udział w limicie") + " " + estimatedPercent(split.mine, locale, split.full === null),
    t("Other usage", "Pozostałe zużycie") + " " + estimatedPercent(split.other, locale, split.full === null),
    t("Unused", "Wolne") + " " + split.unused.toLocaleString(locale, { maximumFractionDigits: 1 }) + "%",
  ].join(" · ");
  return <span className="limit-share-track" role="img" aria-label={summary} title={summary}>
    <span className="limit-share-mine" style={{ width: split.mine + "%" }} />
    <span className="limit-share-other" style={{ width: split.other + "%" }} />
    <span className="limit-share-unused" style={{ width: split.unused + "%" }} />
  </span>;
}

export function LimitShareSettings({ account, accounts }: { account: RailAccount; accounts: RailAccount[] }) {
  const ctx = useContext(ShareContext);
  const { t } = useI18n();
  if (!ctx || account.account.endsWith("::business")) return null;
  if (ctx.state.error) return <GhostButton onClick={ctx.state.reload}>{t("Reload limit shares", "Wczytaj ponownie udziały w limicie")}</GhostButton>;
  const data = ctx.state.data;
  if (!data) return null;
  const saved = data.rules.find(r => r.provider === account.provider && r.account === account.account.toLowerCase());
  return <ShareEditor key={JSON.stringify([account.provider, account.account, data.revision])}
    account={account} accounts={accounts} data={data} saved={saved} />;
}

function ShareEditor({ account, accounts, data, saved }: {
  account: RailAccount; accounts: RailAccount[]; data: LimitShares; saved?: PartialAccount;
}) {
  const { t } = useI18n();
  const privacy = usePrivacy();
  const [partial, setPartial] = useState(!!saved);
  const [reference, setReference] = useState(saved?.reference ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = account.account.toLowerCase(), provider = account.provider;
  const rules = data.rules.filter(r => r.provider === provider);
  const linked = rules.some(r => r.reference === id);
  const options = accounts.filter(other => other.provider === provider && !other.account.endsWith("::business")
    && !other.aliases.some(alias => account.aliases.includes(alias) || rules.some(r => r.account === alias.toLowerCase())))
    .map(other => ({ value: other.account.toLowerCase(), label: other.label }));
  const changed = partial !== !!saved || partial && reference !== (saved?.reference ?? "");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.saveLimitShare({ provider, account: id, partial, reference: partial && reference ? reference : null, revision: data.revision });
      refreshApiData();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiError && e.status === 409) refreshApiData();
    } finally { setBusy(false); }
  };
  return <div className="ui-toolbar account-share-settings">
    <label className="ui-check">
      <input type="checkbox" checked={partial} disabled={busy || privacy || linked} onChange={e => setPartial(e.currentTarget.checked)} />
      {t("Partial account", "Konto częściowe")}
    </label>
    <HelpDot label={t("My share of the limit", "Mój udział w limicie")}>
      <HelpBlock>{t("Count all profiles of this account on this computer. Choose an account whose entire usage is recorded on the same plan.",
        "Zliczamy wszystkie profile tego konta na tym komputerze. Jako wzorzec wybierz konto z tym samym planem, którego cały ruch rejestrujesz.")}</HelpBlock>
      <HelpBlock>{t("This applies after each reset and to past windows. If monitoring recorded no calls on this computer, Mine shows 0% even without a reference.",
        "Ustawienie działa po każdym resecie i obejmuje wcześniejsze okna. Jeśli monitoring nie zarejestrował wywołań na tym komputerze, Twój udział wynosi 0% nawet bez wzorca.")}</HelpBlock>
      <HelpBlock>{t("For each counter, use the current reference cycle above {0}% or the last completed 0–100% cycle.",
        `Dla każdego licznika używamy bieżącego cyklu wzorca powyżej ${CURRENT_REFERENCE_MIN}% lub ostatniego zakończonego cyklu 0–100%.`, [CURRENT_REFERENCE_MIN])}</HelpBlock>
    </HelpDot>
    {linked && <span className="account-periods-note">{t("Used as a reference", "Konto używane jako wzorzec")}</span>}
    {partial && <Field label={t("Reference account", "Konto referencyjne")}>
      <Dropdown ariaLabel={t("Reference account", "Konto referencyjne")} value={reference} onChange={setReference} disabled={busy || privacy}
        options={[{ value: "", label: t("No reference", "Bez wzorca") }, ...options,
          ...(reference && !options.some(o => o.value === reference) ? [{ value: reference, label: t("Unavailable account", "Konto niedostępne"), disabled: true }] : [])]} />
    </Field>}
    {changed && <GhostButton disabled={busy || privacy} onClick={save}>{t("Save", "Zapisz")}</GhostButton>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
