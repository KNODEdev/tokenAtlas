import { useMemo } from "react";
import { isBucket } from "../../../projects/bucket";
import { Bar, EmptyState, ErrorState, LoadingCard, Table, TableColGroup, TableRow, Td, Th } from "../../components/ui";
import { api } from "../../lib/api";
import { compact, duration, pct, usd } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { sinceOf, useUtcNowMs } from "../project-usage/Controls";
import { rankingCostOf, sortSubjects, subjectKey } from "../project-usage/model";
import { Claim, SimplePage, type SimplePageShell } from "./SimplePage";
import { RangeTabs, type SimpleRange } from "./SimpleUsage";

const IDLE_GAP = 15, TOP = 8;
/** Shades of the accent by rank; the table's dot repeats the bar's. */
const shade = (index: number) => Math.max(0.16, 1 - index * 0.2);

/** Projects of the simple view: where the work went, from the same ranking and valuation as Projects. */
export function SimpleProjects({ shell, range, onRange }: { shell: SimplePageShell; range: SimpleRange; onRange: (range: SimpleRange) => void }) {
  const { t } = useI18n();
  const since = sinceOf(range, useUtcNowMs());
  const list = useAsync(signal => api.subjects({ idle_gap: IDLE_GAP, since }, signal), [since], true);
  const cost = useAsync(signal => api.projectCost({ since }, signal), [since], true);
  const listed = list.data && (list.data.since ?? null) === (since ?? null) ? list.data : null;
  const valued = cost.data && (cost.data.since ?? null) === (since ?? null) ? cost.data : null;
  const values = useMemo(() => rankingCostOf(valued), [valued]);
  const rows = useMemo(() => {
    const subjects = (listed?.subjects ?? []).filter(row => !(row.kind === "project" && isBucket(row.id)));
    return sortSubjects(subjects, valued ? "api" : "tokens", values)
      .map(row => ({ key: subjectKey(row), name: row.name, loose: row.kind === "repo", tokens: row.tokens, seconds: row.active_seconds, api: values.api.get(subjectKey(row)) ?? null }));
  }, [listed, valued, values]);
  const measure = (row: { api: number | null; tokens: number }) => valued ? row.api ?? 0 : row.tokens;
  const total = rows.reduce((sum, row) => sum + measure(row), 0);
  const rest = rows.slice(TOP);
  const shown = rest.length < 2 ? rows : [...rows.slice(0, TOP), { key: "rest", name: t("Other projects ({0})", `Pozostałe projekty (${rest.length})`, [rest.length]), loose: false,
    tokens: rest.reduce((sum, row) => sum + row.tokens, 0), seconds: null, api: rest.some(row => row.api !== null) ? rest.reduce((sum, row) => sum + (row.api ?? 0), 0) : null }];
  const share = (row: { api: number | null; tokens: number }) => total > 0 ? measure(row) / total * 100 : 0;
  const top = rows[0], topShare = top ? share(top) : 0;
  const days = Number(range);
  const sum = valued ? t("together {0} at API prices", `razem ${usd(total)} w cenach API`, [usd(total)]) : t("together {0} tokens", `razem ${compact(total)} tokenów`, [compact(total)]);
  return <SimplePage {...shell} controls={<RangeTabs range={range} onRange={onRange} />}>
    {list.error ? <ErrorState message={list.error} onRetry={list.reload} />
      : !listed || !valued && !cost.error ? <LoadingCard label={t("Loading projects", "Wczytuję projekty")} height={320} shape="table" />
      : !top || total <= 0 ? <EmptyState title={t("No project work in this range", "Brak pracy w projektach w tym zakresie")}
          detail={t("Project totals appear after usage is recorded.", "Sumy projektów pojawią się po zapisaniu zużycia.")} />
      : <>
        {cost.error && <ErrorState message={cost.error} onRetry={cost.reload} />}
        <Claim title={topShare > 50 ? t("More than half of the work went to {0}", `Ponad połowa pracy poszła na ${top.name}`, [top.name])
          : t("Most of the work went to {0}: {1}", `Najwięcej pracy poszło na ${top.name}: ${pct(topShare)}`, [top.name, pct(topShare)])}
          detail={t("Last {0} days, {1}.", `Ostatnie ${days} dni, ${sum}.`, [days, sum])} />
        <div className="simple-split" role="img" aria-label={t("Split of the work between projects", "Podział pracy między projekty")}>
          {shown.map((row, index) => <span key={row.key} title={`${row.name}: ${pct(share(row))}`} style={{ flexGrow: share(row), opacity: shade(index) }} />)}</div>
        <Table tableId="simple-projects" fixed><TableColGroup><col style={{ width: "34%" }} /><col style={{ width: "26%" }} /><col /><col /><col /></TableColGroup><thead><tr><Th>{t("Project", "Projekt")}</Th><Th>{t("Share", "Udział")}</Th>
          <Th align="right">{t("Tokens", "Tokeny")}</Th><Th align="right">{t("API value", "Wartość API")}</Th>
          <Th align="right" title={t("Estimated from the gaps between calls; a pause over {0} min ends a stretch of work.", `Szacunek z przerw między wywołaniami; przerwa ponad ${IDLE_GAP} min kończy odcinek pracy.`, [IDLE_GAP])}>{t("Working time", "Czas pracy")}</Th></tr></thead>
          <tbody>{shown.map((row, index) => <TableRow key={row.key}>
            <Td title={row.name}><span className="simple-project"><span className="simple-dot" style={{ background: "var(--accent)", opacity: shade(index) }} /><span>{row.name}</span>
              {row.loose && <button type="button" className="simple-link" onClick={shell.onMore} title={t("A folder without a project; assign it in Projects.", "Folder bez projektu; przypiszesz go w Projektach.")}>{t("Assign", "Przypisz")}</button>}</span></Td>
            <Td><span className="simple-share"><Bar value={share(row)} /><span className="mono">{pct(share(row))}</span></span></Td>
            <Td mono align="right">{compact(row.tokens)}</Td>
            <Td mono align="right">{row.api === null ? <span className="ui-missing">{t("no price", "brak ceny")}</span> : usd(row.api)}</Td>
            <Td mono align="right">{row.seconds === null ? "" : `≈ ${duration(row.seconds / 3600)}`}</Td>
          </TableRow>)}</tbody></Table>
      </>}
  </SimplePage>;
}
