import assert from "node:assert/strict";
import { Database } from "../../src/db/sqlite";
import { withReadSnapshot } from "../../src/db/analysis";
import { buildProjectCost } from "../../src/server/project-cost";
import { buildRepoHistory, listSubjects, type RepoHistoryOpts } from "../../src/server/repo-history";
import type { RateCard } from "../../src/server/pricing";
import { instrumentSql } from "./sql-instrumentation";

const rawOrFact = /\b(?:FROM|JOIN)\s+["`\[]?(?:events|claude_events|grok_events|gemini_events|oc_events|usage_ledger_facts|codex_price_ledger_events)\b/i;
const round = (n: number) => Math.round(n * 1000) / 1000;

export class ReadStats {
  queries = 0;
  rows = 0;
  sql_ms = 0;
  raw_or_fact_queries = 0;
  raw_or_fact_rows = 0;
  codex_day_queries = 0;
  codex_day_rows = 0;

  add(sql: string, ms: number, rows: number) {
    this.queries++;
    this.rows += rows;
    this.sql_ms += ms;
    if (rawOrFact.test(sql)) {
      this.raw_or_fact_queries++;
      this.raw_or_fact_rows += rows;
    }
    if (sql.includes("SUM(a.uncached+a.cached+a.writes+a.output) tokens") && sql.includes("MIN(a.gap_from_ms)")) {
      this.codex_day_queries++;
      this.codex_day_rows += rows;
    }
  }
}

/** Like a data worker, keep the reader open but start a new snapshot for every report. */
export function openConsumerReader(file: string) {
  let current: ReadStats | null = null;
  const db = instrumentSql(new Database(file, { readonly: true }), () => current);
  db.exec("PRAGMA busy_timeout=3000; PRAGMA cache_size=-32768; PRAGMA mmap_size=268435456; PRAGMA temp_store=MEMORY");
  function measure<T>(read: () => T) {
    const stats = new ReadStats();
    current = stats;
    const start = performance.now();
    try {
      const value = withReadSnapshot(db, read);
      return { value, stats: { ms: round(performance.now() - start), ...stats, sql_ms: round(stats.sql_ms) } };
    } finally { current = null; }
  }
  return {
    db, measure,
    close() {
      try { assert.deepEqual(db.query("SELECT total_changes() n").get(), { n: 0 }, "Report reader wrote data"); }
      finally { db.close(true); }
    },
  };
}

export type ConsumerReader = ReturnType<typeof openConsumerReader>;
type Inputs = Pick<RepoHistoryOpts, "eras" | "plansCatalog" | "declarations" | "homeToSubId">;

export function readProjectReports(reader: ConsumerReader, rates: RateCard, range: { since: string; until: string }, inputs: Inputs) {
  const { db, measure } = reader;
  const { homeToSubId = new Map<string, string>(), ...options } = inputs;
  const project = measure(() => buildProjectCost(db, rates, homeToSubId, { ...range, ...options }));
  const history = measure(() => buildRepoHistory(db, {
    ...range, ...options, homeToSubId, rateCards: rates, projectId: "alpha", repo: null,
    granularity: "month", by: "account", idleGapMinutes: 15,
  }));
  const selector = measure(() => listSubjects(db, 15, range, { ...options, homeToSubId, rateCards: rates }));
  const consumers = { project_cost: project.stats, history: history.stats, ranking: selector.stats };
  return {
    project: project.value, history: history.value, selector: selector.value,
    timings: {
      ms: round(Object.values(consumers).reduce((sum, s) => sum + s.ms, 0)),
      raw_or_fact_queries: Object.values(consumers).reduce((sum, s) => sum + s.raw_or_fact_queries, 0),
      consumers,
    },
  };
}

export type ReadTimings = ReturnType<typeof readProjectReports>["timings"];

function percentiles(ms: number[]) {
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (fraction: number) => sorted[Math.ceil(sorted.length * fraction) - 1]!;
  return { p50_ms: at(0.5), p95_ms: at(0.95), min_ms: sorted[0]!, max_ms: sorted.at(-1)! };
}

export function distribution(reads: ReadTimings[]) {
  assert.ok(reads.length >= 20, "Timing distributions require at least 20 samples");
  const samples = reads.map(({ ms, raw_or_fact_queries, consumers }) => ({ ms, raw_or_fact_queries, consumers }));
  const byConsumer = (name: keyof ReadTimings["consumers"]) => percentiles(samples.map(s => s.consumers[name].ms));
  return {
    count: samples.length, ...percentiles(samples.map(s => s.ms)),
    consumers: { project_cost: byConsumer("project_cost"), history: byConsumer("history"), ranking: byConsumer("ranking") },
    samples,
  };
}
