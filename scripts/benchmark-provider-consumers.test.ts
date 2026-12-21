import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ReadTimings } from "./lib/project-consumer-reads";

test("the two-day consumer benchmark preserves projects across a real restart and measures distinct reads", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tokenatlas-consumer-smoke-"));
  const file = path.join(root, "report.json");
  try {
    const child = Bun.spawn([process.execPath, "--no-env-file", "--no-install",
      path.join(import.meta.dir, "benchmark-provider-consumers.ts"), file, "2", "--codex"], {
      env: { ...process.env, TMP: root, TEMP: root, TMPDIR: root }, stdout: "ignore", stderr: "inherit",
    });
    expect(await child.exited).toBe(0);
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(report.first_read.value.project).toMatchObject({ calls: 8, tokens: 9080 });
    expect(report.restarted_first_read.value).toEqual(report.corrections.token_correction.value);
    expect(report.restarted_first_read.value.project).toMatchObject({ calls: 9, tokens: 1_011_210 });
    expect(report.restarted_first_read.value.selector.map((row: { id: string }) => row.id)).toEqual(["alpha", "beta"]);
    for (const batch of [report.repeated_reads, report.restarted_process_reads, report.codex.repeated_reads]) {
      expect(batch.samples).toHaveLength(25);
      for (const phase of ["project_cost", "history", "ranking"]) {
        expect(batch.consumers[phase].p95_ms).toBeGreaterThanOrEqual(batch.consumers[phase].p50_ms);
      }
    }
    const first: ReadTimings = report.codex.first_read;
    expect(first.consumers.history.codex_day_queries).toBe(1);
    expect(first.consumers.history.codex_day_rows).toBeGreaterThan(0);
    expect(first.consumers.ranking.codex_day_queries).toBe(0);
    const repeated: ReadTimings[] = report.codex.repeated_reads.samples;
    expect(repeated.every(({ consumers }) => consumers.history.codex_day_queries === 0
      && consumers.ranking.codex_day_queries === 0 && consumers.ranking.raw_or_fact_queries === 0)).toBe(true);
    expect(fs.readdirSync(root)).toEqual(["report.json"]);
  } finally {
    if (path.dirname(fs.realpathSync(root)) !== fs.realpathSync(os.tmpdir())) throw new Error("Unexpected smoke directory");
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}, 30_000);
