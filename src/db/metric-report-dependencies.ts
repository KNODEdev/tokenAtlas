import type { Database } from "./sqlite";
/** Dated dependency clocks are published in the same transaction as their prepared facts. */
export function bumpMetricDependencyDays(
  db: Database,
  source: string,
  instants: Iterable<string>,
): void {
  if (
    !db
      .query(
        "SELECT 1 FROM sqlite_master WHERE name='analysis_source_revisions'",
      )
      .get()
  )
    return;
  const days = new Set(
    [...instants]
      .filter((at) => Number.isFinite(Date.parse(at)))
      .map((at) => new Date(at).toISOString().slice(0, 10)),
  );
  const bump = db.query(
    "INSERT INTO analysis_source_revisions(source,bucket,revision) VALUES(?,?,1) ON CONFLICT(source,bucket) DO UPDATE SET revision=revision+1",
  );
  for (const day of days) bump.run(source, day);
}

export function bumpMetricDependencyRange(
  db: Database,
  provider: string,
  account: string,
  from: number,
  until: number | null,
): void {
  if (
    !db
      .query(
        "SELECT 1 FROM sqlite_master WHERE name='analysis_source_revisions'",
      )
      .get()
  )
    return;
  db.query(
    "INSERT INTO analysis_source_revisions(source,bucket,revision) VALUES('metric_period_ranges',?,1) ON CONFLICT(source,bucket) DO UPDATE SET revision=revision+1",
  ).run(
    JSON.stringify([
      provider,
      account,
      from,
      Number.isFinite(until) ? until : null,
    ]),
  );
}
