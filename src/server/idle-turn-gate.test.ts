import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "../db/sqlite";
import { startAnalysisMaintenance, type AnalysisMaintenanceResult } from "./analysis-maintenance";
import { FAILED_JOB_RETRY_MS, IDLE_HEARTBEAT_MS, IdleTurnGate } from "./idle-turn-gate";

function twoConnections() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-idle-turn-")), dbPath = path.join(root, "test.sqlite");
  const db = new Database(dbPath);
  // Confirmed folders make this an existing installation; a new one has no access and its writer runs no job.
  db.exec(`CREATE TABLE facts(n INTEGER); CREATE TABLE sync_runs(status TEXT); CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO meta VALUES('setup:locations-confirmed','2026-09-01T00:00:00.000Z'); PRAGMA journal_mode=WAL`);
  const other = new Database(dbPath);
  return { root, dbPath, db, other, close() {
    db.close(); other.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } };
}

test("a settled turn is repeated only for a commit, an own write, other inputs or the heartbeat", () => {
  const { db, other, close } = twoConnections();
  let now = 1_000;
  const gate = new IdleTurnGate(db, () => now), rates = {};
  const settle = (failed = false) => gate.settle("config", rates, gate.dataVersion(), failed);
  try {
    expect(gate.idle("config", rates)).toBe(false);
    settle();
    expect(gate.idle("config", rates)).toBe(true);
    expect(gate.idle("other config", rates)).toBe(false);
    expect(gate.idle("config", {})).toBe(false);

    other.exec("INSERT INTO facts VALUES(1)");
    expect(gate.idle("config", rates)).toBe(false);
    settle();
    db.exec("INSERT INTO facts VALUES(2)");
    expect(gate.idle("config", rates)).toBe(false);

    settle();
    now += IDLE_HEARTBEAT_MS - 1;
    expect(gate.idle("config", rates)).toBe(true);
    now += 1;
    expect(gate.idle("config", rates)).toBe(false);

    settle(true);
    now += FAILED_JOB_RETRY_MS;
    expect(gate.idle("config", rates)).toBe(false);

    settle();
    gate.reset();
    expect(gate.idle("config", rates)).toBe(false);
  } finally { close(); }
});

test("a commit made while the turn ran is not taken for settled", () => {
  const { db, other, close } = twoConnections();
  const gate = new IdleTurnGate(db), rates = {};
  try {
    const before = gate.dataVersion();
    expect(db.query("SELECT count(*) n FROM facts").get()).toEqual({ n: 0 });
    other.exec("INSERT INTO facts VALUES(1)");
    gate.settle("config", rates, before);
    expect(gate.idle("config", rates)).toBe(false);
  } finally { close(); }
});

test("an idle background writer writes nothing, not even its lease, and wakes for a commit or a configuration change", async () => {
  const { dbPath, other, close } = twoConnections();
  let config = { subscriptions: [] as { id: string; vendor: string }[], sources: [] }, result: AnalysisMaintenanceResult | undefined;
  const maintenance = startAnalysisMaintenance(dbPath, () => config, () => true, next => { result = next; },
    { turnMs: 0, setTimeout: (() => ({ unref() {} })) as unknown as typeof setTimeout, clearTimeout: (() => {}) as typeof clearTimeout });
  const turn = async () => { result = undefined; maintenance.update(); await maintenance.waitForIdle(); return result!; };
  const untilIdle = async () => { for (let i = 0; i < 20; i++) if ((await turn()).idle) return true; return false; };
  const version = () => (other.query("PRAGMA data_version").get() as { data_version: number }).data_version;
  try {
    const first = await turn();
    expect(first.idle).toBeUndefined();
    expect(first.answersStored).toBe(true);
    expect(await untilIdle()).toBe(true);
    const quiet = version();
    for (let i = 0; i < 5; i++) expect(await turn()).toMatchObject({ idle: true, catchUpNeeded: false, errors: {} });
    expect(version()).toBe(quiet);

    other.exec("INSERT INTO facts VALUES(1)");
    expect((await turn()).idle).toBeUndefined();
    expect(await untilIdle()).toBe(true);

    config = { ...config, subscriptions: [{ id: "grok-x", vendor: "grok" }] };
    expect((await turn()).idle).toBeUndefined();
  } finally { await maintenance.close(); close(); }
}, 30_000);
