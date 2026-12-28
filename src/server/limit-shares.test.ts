import { afterAll, afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CAPACITY_CYCLE_RESULTS_SQL } from "../db/capacity-cycle-results";
import type { CodexComparisonWindow as Window, WindowUsage } from "../shared/codex-accounting";
import { estimateLimitShare, limitReference, localSample, type LimitShareEdit } from "../shared/limit-shares";
import type { AppContext } from "./app-context-types";
import { capacityCycleConfiguration, capacityCycleStateKey } from "./capacity-cycle-producer";
import { handleLimitShares, readLimitShareCourse, readLimitShares } from "./limit-shares";

const now = Date.parse("2026-03-11T12:00:00Z");
const counter = '["codex","codex",10080]';
const rule = { provider: "codex", account: "part", reference: "ref" };
const settings = { revision: "empty", rules: [rule] };
const usage = (api: number): WindowUsage => ({
  events: 1, tokens: 10, input: 10, output: 0, cached: 0, fast_tokens: 0, unknown_tokens: 0,
  priced_tokens: 10, unpriced_events: 0, credits_low: 0, credits_high: 0, api_standard: api, api_normalized: api,
});
function cycle(account: string, startDay: number, pp: number, api: number): Window {
  const start = new Date(Date.UTC(2026, 2, startDay)).toISOString();
  const reset = new Date(Date.UTC(2026, 2, startDay + 7)).toISOString();
  return { id: account + startDay, start, end: new Date(Math.min(now, Date.parse(reset) - 1000)).toISOString(),
    cycle_start: start, cycle_end: reset, reset, account, window_minutes: 10080, plan: "prolite",
    plan_detail: { status: "resolved", multiplier: 5, label: "Pro 5x" }, start_percent: 0, end_percent: pp, observed_pp: pp,
    start_basis: "reset", max_gap_hours: 0, probes: 18, usage: usage(api), models: [],
    sources: [{ name: "codex/desktop-profile", ...usage(api) }] };
}
const machine = { machine: "DESKTOP", machines: ["desktop", "desktop-pro"] };
const first = cycle("ref", 3, 100, 1000);
const target = cycle("part", 10, 48, 480);
const scope = fs.mkdtempSync(path.join(os.tmpdir(), "tokenatlas-shares-"));
let db: Database;
function fixture() {
  db = new Database(":memory:");
  db.exec(CAPACITY_CYCLE_RESULTS_SQL);
  db.exec(`CREATE TABLE limit_windows (provider TEXT, account TEXT);
    INSERT INTO limit_windows VALUES ('codex','part'),('codex','ref'),('claude','elsewhere'),('codex','extra');
    CREATE TABLE limit_window_state(provider TEXT,account TEXT,scope TEXT,status TEXT);
    CREATE TABLE probe_source_tuples(machine TEXT);
    INSERT INTO probe_source_tuples VALUES ('desktop'), ('desktop-pro');`);
  const ctx = { sqlite: db, accounts: { subscriptions: [], sources: [] }, plans: {}, plansCatalog: { provider_groups: [] }, cycles: {} } as unknown as AppContext;
  for (const id of ["part", "ref"]) {
    db.query("INSERT INTO limit_window_state VALUES ('codex',?,?,'ready')").run(id, counter);
    db.query("INSERT INTO capacity_cycle_result_state VALUES (?,?)").run(capacityCycleStateKey("codex", id), capacityCycleConfiguration(ctx, "codex", id, []));
  }
  function put(w: Window, meter = counter) {
    db.query(`INSERT OR REPLACE INTO capacity_cycle_results(provider,account,counter,window_id,start_ts,end_ts,window_minutes,dirty,body)
      VALUES ('codex',?,?,?,?,?,?,0,?)`).run(w.account, meter, w.id, w.start, w.reset, w.window_minutes!, JSON.stringify(w));
  }
  put(first); put(target);
  const read = () => readLimitShares(ctx, settings, now, machine.machine).meters[0]!;
  return { ctx, put, read };
}
afterEach(() => {
  db?.close();
  fs.rmSync(path.join(scope, "limit-shares.json"), { force: true });
});
afterAll(() => fs.rmdirSync(scope));

test("the numerator is the normalized value of this computer across profiles, not the percentage of recorded traffic", () => {
  const w = { ...target, sources: [
    { ...usage(150), name: "codex/DESKTOP-x", api_normalized: 90 },
    { ...usage(10), name: "codex/desktop-y", unpriced_events: 1, events: 3 },
    { ...usage(250), name: "codex/desktop-pro-x" }, { ...usage(130), name: "unknown" },
  ] };
  const local = localSample(w, machine);
  expect(local.local).toBe(100);
  expect(estimateLimitShare(local, [limitReference(first, now)!])).toMatchObject({ percent: 10, incomplete: true });
  expect(estimateLimitShare(localSample({ ...w, sources: [] }, machine), [limitReference(first, now)!]).reason).toBe("traffic");
  expect(estimateLimitShare({ ...local, used: 5 }, [limitReference(first, now)!]).reason).toBe("conflict");
});

test("an estimate up to a quarter above the reading stays raw, a larger one is a conflict", () => {
  const reference = [limitReference(first, now)!];
  const at = (used: number, amount: number) => estimateLimitShare({ ...localSample(target, machine), used, local: amount }, reference);
  expect(at(19, 217)).toMatchObject({ reason: null, percent: 21.7 });
  expect(at(20, 250)).toMatchObject({ reason: null, percent: 25 });
  expect(at(20, 251).reason).toBe("conflict");
  // One point still covers whole-percent rounding at the start of a window.
  expect(at(1, 20)).toMatchObject({ reason: null, percent: 2 });
  expect(at(1, 21).reason).toBe("conflict");
  expect(at(100, 1100)).toMatchObject({ reason: null });
  expect(at(18, 432).reason).toBe("conflict");
});

test("the selected course starts at the first matched reading and ends with the same local amount as the bar", () => {
  const { ctx, put } = fixture();
  const q = new URLSearchParams({ provider: rule.provider, account: rule.account, counter, course: target.id });
  const read = () => readLimitShareCourse(ctx, settings, q, machine.machine);
  expect(read()).toBeNull();
  db.exec("CREATE TABLE window_usage(provider,account,counter,window_id,cycle,readings)");
  const begin = Date.parse(target.start), end = Date.parse(target.end);
  const reading = (time: number, value: number, source_totals?: number[][]) =>
    ({ ts: new Date(time).toISOString(), usage: { ...usage(value + 100), api_normalized: value }, source_totals });
  const store = (w: Window, readings: ReturnType<typeof reading>[]) => {
    put(w);
    db.exec("DELETE FROM window_usage");
    db.query("INSERT INTO window_usage VALUES('codex','part',?,?,?,?)")
      .run(counter, w.id, JSON.stringify(w), JSON.stringify(readings));
  };
  store(target, [reading(begin + 1, 25), reading(begin + 2, 25), reading(end, 480), reading(end + 1, 500)]);
  expect(read()?.course).toEqual([[begin + 1, 25], [begin + 2, 25], [end, 480]]);
  store({ ...target, start_basis: "partial" }, [reading(begin, 90), reading(begin + 1, 180), reading(end, 570)]);
  expect(read()?.course).toEqual([[begin, 0], [begin + 1, 90], [end, 480]]);
  store(target, [reading(begin, 0), reading(end, 470)]);
  expect(read()).toBeNull();
  const mixed = { ...target, sources: [
    { ...usage(350), name: "codex/desktop-pro-x" }, { ...usage(100), name: "codex/desktop-x" }, { ...usage(30), name: "codex/desktop-y" },
  ] };
  store(mixed, [reading(begin, 0), reading(end, 480)]);
  expect(read()).toBeNull();
  store(mixed, [reading(begin, 0), reading(begin + 1, 50, [[1, 50]]), reading(begin + 2, 400, [[0, 350]]),
    reading(end, 480, [[1, 100], [2, 30]])]);
  expect(read()?.course).toEqual([[begin, 0], [begin + 1, 50], [begin + 2, 50], [end, 130]]);
  expect(readLimitShareCourse(ctx, { ...settings, rules: [] }, q, machine.machine)).toBeNull();
  db.exec("UPDATE capacity_cycle_results SET preparing=1 WHERE account='part'");
  expect(read()).toBeNull();
});

test("exactly 15% uses the last full cycle, above 15% switches to the current compatible meter", () => {
  const { put, read } = fixture();
  const figure = () => { const m = read(); return estimateLimitShare(m.recent[0]!, m.references); };
  put(cycle("ref", 10, 15, 225));
  expect(figure().percent).toBe(48);
  put(cycle("ref", 10, 16, 320));
  expect(figure().percent).toBe(24);
  put({ ...cycle("ref", 10, 80, 320), plan: "pro", plan_detail: { status: "resolved", label: "Pro 20x", multiplier: 20 } });
  expect(figure().percent).toBe(48);
  put({ ...first, observed_pp: 99, end_percent: 99 });
  expect(figure().reason).toBe("reference");
  put({ ...first, window_minutes: 300 }, '["codex","codex",300]');
  expect(figure().reason).toBe("reference");
});

test("an intervening unfinished cycle does not displace the most recent full reference", () => {
  const { put, read } = fixture();
  put(cycle("ref", -4, 100, 800));
  put(cycle("ref", 3, 73, 600));
  put(cycle("ref", 10, 11, 150));
  expect(read().references.map(r => r.full)).toEqual([800]);
});

test("mixed plans, changed allowances, ambiguous readings and missing prices do not establish a reference", () => {
  for (const patch of [{ declared_plan_meter_mismatch: true }, { plan_detail: { status: "mixed" } },
    { promotion: { status: "mixed" } }, { cycle_end_basis: "uncertain" }, { start_basis: "partial" },
    { start_percent: 10 }, { usage: { ...usage(0), unpriced_events: 1 } }])
    expect(limitReference({ ...first, ...patch } as Window, now)).toBeNull();
  const sample = localSample(target, machine);
  const boosted = { ...first, promotion: { status: "configured", factor: 2, regime_ids: [], notes: [], sources: [] } } as Window;
  expect(estimateLimitShare(sample, [limitReference(boosted, now)!]).reason).toBe("reference");
});

test("preparing or stale results cannot be mistaken for an up-to-date measurement", () => {
  const { read } = fixture();
  db.exec("UPDATE capacity_cycle_results SET preparing=1 WHERE account='ref'");
  expect(read().references).toEqual([]);
  db.exec("UPDATE capacity_cycle_results SET preparing=0,dirty=1 WHERE account='ref'");
  expect(read().references).toEqual([]);
  db.exec("INSERT INTO capacity_cycle_result_dirty(provider,account,from_ms) VALUES ('codex','part',0)");
  expect(read().recent).toEqual([]);
});

test("observed accounts can be saved, read back and unmarked, with no self, cross-provider, chained or stale edits", async () => {
  const { ctx } = fixture();
  const request = (edit?: Partial<LimitShareEdit>) => handleLimitShares(ctx, new Request("http://localhost/api/limit-shares", edit && {
    method: "POST", body: JSON.stringify({ ...rule, revision: "empty", partial: true, ...edit }),
  }), scope);
  expect((await (await request()).json()).rules).toEqual([]);
  for (const reference of ["part", "elsewhere", "nonexistent"]) expect((await request({ reference })).status).toBe(400);
  const { revision } = await (await request({})).json();
  expect((await (await request()).json()).rules).toEqual([rule]);
  expect((await request({})).status).toBe(409);
  expect((await request({ revision, account: "ref", reference: "extra" })).status).toBe(409);
  expect((await request({ revision, account: "extra", reference: "part" })).status).toBe(409);
  expect((await request({ revision, partial: false, reference: null })).status).toBe(200);
  expect((await (await request()).json()).rules).toEqual([]);
});
