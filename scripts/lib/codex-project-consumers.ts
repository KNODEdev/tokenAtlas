import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ARCHIVE_LOGICAL_ROOT } from "../../src/config/paths";
import { contextPreviewFixture } from "../../src/server/codex-context-preview.fixture";
import { distribution, openConsumerReader, readProjectReports } from "./project-consumer-reads";

/** The provider fixture has no Codex traffic. Prepare a separate ledger once for this read comparison. */
export function benchmarkCodexProjects(sandbox: string, days: number, samples: number) {
  const start = Date.parse("2026-09-01T00:00:00Z");
  const day = (i: number) => new Date(start + i * 86_400_000).toISOString().slice(0, 10);
  const range = { since: day(0), until: day(days - 1) };
  const fixture = contextPreviewFixture(false, undefined, db => {
    db.exec("DELETE FROM events");
    const insert = db.query(`INSERT INTO events(home,path,source_offset,ts,model,in_tok,cached_in,cache_write,
      out_tok,reasoning_out,service_tier,usage_status,cache_write_status,project_id,project,repo,surface)
      VALUES(?,?,?,?,?,1000,0,0,100,0,'default','valid','reported',?,?,?,'cli')`);
    db.transaction(() => {
      for (let i = 0; i < days; i++) for (const project of ["alpha", "beta"]) {
        const hour = project === "alpha" ? 8 : 14;
        for (let call = 0; call < 10; call++) {
          const ts = new Date(start + i * 86_400_000 + hour * 3_600_000 + call * 120_000).toISOString();
          insert.run(`${ARCHIVE_LOGICAL_ROOT}/codex/main`, `${project}-${i}.jsonl`, (call + 1) * 100,
            ts, call % 2 ? "api-only" : "m", project, project, `repo-${project}`);
        }
      }
    })();
    insert.finalize();
  });
  const file = path.join(sandbox, "codex.sqlite");
  try { fs.writeFileSync(file, fixture.db.serialize()); }
  finally { fixture.db.close(true); }
  const reader = openConsumerReader(file);
  try {
    const { ctx, rates } = fixture;
    const run = () => readProjectReports(reader, rates, range, {
      declarations: ctx.accounts.subscriptions, homeToSubId: ctx.homeToSubId, plansCatalog: ctx.plansCatalog,
    });
    const first = run();
    assert.equal(first.project.totals.calls, days * 20);
    assert.equal(first.project.totals.tokens, days * 22_000);
    assert.equal(first.history.totals.calls, days * 10);
    assert.equal(first.history.totals.tokens, days * 11_000);
    assert.equal(first.history.totals.active_seconds, days * 9 * 120);
    assert.equal(first.history.totals.session_seconds, days * 9 * 120);
    assert.deepEqual(first.selector.map(row => row.id).sort(), ["alpha", "beta"]);
    for (const row of first.selector) {
      assert.equal(row.calls, days * 10);
      assert.equal(row.tokens, days * 11_000);
      assert.equal(row.active_seconds, first.history.totals.active_seconds);
    }
    const fingerprint = ({ project, history, selector }: ReturnType<typeof run>) =>
      createHash("sha256").update(JSON.stringify([project, history, selector])).digest("hex");
    const expected = fingerprint(first);
    const reads = Array.from({ length: samples }, () => {
      const result = run();
      assert.equal(fingerprint(result), expected);
      return result.timings;
    });
    return { period: range, calls: days * 20, response_sha256: expected, history_totals: first.history.totals,
      first_read: first.timings, repeated_reads: distribution(reads) };
  } finally { reader.close(); }
}
