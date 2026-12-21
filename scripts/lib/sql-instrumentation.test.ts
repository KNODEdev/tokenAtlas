import { expect, test } from "bun:test";
import { Database } from "../../src/db/sqlite";
import { ReadStats } from "./project-consumer-reads";
import { instrumentSql } from "./sql-instrumentation";

test("consumer counters count executions and returned rows, including cached, unused and partially read statements", () => {
  let stats = new ReadStats();
  const db = instrumentSql(new Database(":memory:"), () => stats);
  try {
    db.exec("CREATE TABLE grok_events(n INTEGER); INSERT INTO grok_events VALUES(1),(2); CREATE TABLE oc_events(n INTEGER)");
    const prepared = db.query("SELECT n FROM grok_events");
    db.prepare("SELECT n FROM oc_events");
    expect(stats.queries).toBe(0);
    prepared.all();
    db.query("SELECT n FROM grok_events").values();
    db.prepare("SELECT n FROM oc_events").get();
    expect(stats).toMatchObject({ queries: 3, rows: 4, raw_or_fact_queries: 3, raw_or_fact_rows: 4 });

    stats = new ReadStats();
    for (const _ of prepared.iterate()) break;
    prepared.get();
    db.query("SELECT 1").get();
    expect(stats).toMatchObject({ queries: 3, rows: 3, raw_or_fact_queries: 2, raw_or_fact_rows: 2 });
  } finally { db.close(true); }
});
