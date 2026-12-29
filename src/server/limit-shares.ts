import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { localStateRoot } from "../config/local-identity";
import { MACHINE } from "../config/paths";
import { withReadSnapshot } from "../db/analysis";
import { hasCapacityCycleResults } from "../db/capacity-cycle-results";
import { limitWindowsReady } from "../db/limit-windows";
import { ACCOUNT_PERIODS, loadPeriods } from "../db/period-store";
import type { CodexComparisonWindow } from "../shared/codex-accounting";
import { limitReference, localSample, localSource, type LocalCourse, type LimitShareEdit, type LimitShareSettings, type LimitShares, type PartialAccount } from "../shared/limit-shares";
import type { AppContext } from "./app-context-types";
import { buildAccountResolver } from "./account-resolver";
import { normEraKey, normEraVendor } from "./eras";
import { capacityCycleConfiguration, capacityCycleStateKey, capacityCycleSubjects, type CapacityCycleResultRow } from "./capacity-cycle-producer";
import { readManualCapacity } from "./manual-capacity";
import { knownMachines } from "./source-machines";
import { readWindowSums, WindowUsagePreparing } from "./window-usage-read";
import type { WindowReadingSums } from "./window-usage-contracts";

const file = "limit-shares.json";
const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 256 && id === id.trim().toLowerCase();
function validRule(r: PartialAccount) {
  return r && validId(r.provider) && validId(r.account) && (r.reference === null || validId(r.reference) && r.reference !== r.account);
}
export function readLimitShareSettings(root = localStateRoot()): LimitShareSettings {
  const target = path.join(root, file);
  if (!fs.existsSync(target)) return { revision: "empty", rules: [] };
  const data = JSON.parse(fs.readFileSync(target, "utf8"));
  if (data?.schema !== 1 || typeof data.revision !== "string" || !Array.isArray(data.rules) || !data.rules.every(validRule))
    throw new Error("Invalid limit share settings");
  return { revision: data.revision, rules: data.rules };
}

function saveSettings(root: string, rules: PartialAccount[]): LimitShareSettings {
  const settings = { revision: randomUUID(), rules };
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const target = path.join(root, file), temp = target + "." + settings.revision + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify({ schema: 1, ...settings }) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, target);
  } finally { fs.rmSync(temp, { force: true }); }
  return settings;
}

function publishedWindows(ctx: AppContext, provider: string) {
  const db = ctx.sqlite;
  const manual = provider === "codex" ? [] : readManualCapacity(provider).measurements;
  const state = db.query("SELECT value FROM capacity_cycle_result_state WHERE key=?");
  const dirty = db.query(`SELECT 1 FROM capacity_cycle_result_dirty WHERE provider IN (?, '*') AND account IN (?, '*')
    AND from_ms<? AND (until_ms IS NULL OR until_ms>?) LIMIT 1`);
  const ready = (id: string) => (state.get(capacityCycleStateKey(provider, id)) as { value: string } | null)?.value
    === capacityCycleConfiguration(ctx, provider, id, manual);
  const read = (r: CapacityCycleResultRow) => {
    if (!r.body || r.dirty || r.preparing || r.error || dirty.get(provider, r.account, Date.parse(r.end_ts), Date.parse(r.start_ts))) return null;
    const w = JSON.parse(r.body) as CodexComparisonWindow;
    return w.account === r.account && w.id === r.window_id && w.window_minutes === r.window_minutes ? w : null;
  };
  return { ready, read };
}

/** Clip observed local logins to their effective ownership after historical corrections. */
function localMonitoring(db: AppContext["sqlite"], scope: LimitShares) {
  const periods = db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_periods'").get()
    ? loadPeriods(db, ACCOUNT_PERIODS) : [];
  const resolver = buildAccountResolver(periods);
  const local = periods.filter(p => p.origin === "observed" && p.readings > 0 && p.firstSeen && p.lastSeen
    && localSource(p.subject, scope));
  return (provider: string, account: string) => {
    const ranges = resolver.plan(provider, account).ranges;
    return local.filter(p => normEraVendor(p.provider) === provider && p.value.toLowerCase() === account)
      .flatMap(p => ranges.filter(r => r.source === normEraKey(p.subject)).flatMap(r => {
        const first = Math.max(r.from, Date.parse(p.firstSeen!));
        const last = Math.min(r.until - 1, Date.parse(p.lastSeen!));
        return first <= last ? [{ first, last }] : [];
      }));
  };
}

/** Reuse published samples and dated account periods. Never import sessions on a card refresh. */
export function readLimitShares(ctx: AppContext, settings: LimitShareSettings, now = Date.now(), machine = MACHINE): LimitShares {
  const db = ctx.sqlite;
  const result: LimitShares = { ...settings, machine, machines: [], meters: [] };
  if (!settings.rules.length || !hasCapacityCycleResults(db)) return result;
  return withReadSnapshot(db, () => {
    result.machines = knownMachines(db);
    const monitoringFor = localMonitoring(db, result);
    const at = new Date(now).toISOString();
    const counters = db.query("SELECT DISTINCT counter,window_minutes FROM capacity_cycle_results WHERE provider=? AND account=?");
    const select = `SELECT * FROM capacity_cycle_results WHERE provider=? AND account=? AND counter=?
      AND window_minutes=? AND window_id NOT LIKE 'manual:%'`;
    const recent = db.query(`${select} AND start_ts<=? ORDER BY end_ts DESC LIMIT 2`);
    const current = db.query(`${select} AND start_ts<=? AND end_ts>? ORDER BY end_ts DESC LIMIT 1`);
    const full = db.query(`${select} AND end_ts<=? AND json_extract(body,'$.observed_pp')=100
      ORDER BY end_ts DESC`);
    for (const { provider, account, reference } of settings.rules) {
      if (reference && settings.rules.some(r => r.provider === provider && r.account === reference)) continue;
      const { ready, read } = publishedWindows(ctx, provider);
      if (!ready(account)) continue;
      const monitoring = monitoringFor(provider, account);
      for (const row of counters.all(provider, account) as { counter: string; window_minutes: number }[]) {
        const { counter, window_minutes: minutes } = row;
        const samples = limitWindowsReady(db, provider, account, counter)
          ? (recent.all(provider, account, counter, minutes, at) as CapacityCycleResultRow[]).flatMap(r => {
            const w = read(r);
            return w ? [localSample(w, result, monitoring)] : [];
          }) : [];
        const references = [];
        if (reference && ready(reference) && limitWindowsReady(db, provider, reference, counter)) {
          const args = [provider, reference, counter, minutes, at] as const;
          // A reset can close a 100% window without a reliable boundary. Keep the last usable scale.
          for (const rows of [current.iterate(...args, at), full.iterate(...args)]) {
            for (const r of rows as Iterable<CapacityCycleResultRow>) {
              const w = read(r);
              const ref = w && limitReference(w, now);
              if (ref) { references.push(ref); break; }
            }
          }
        }
        result.meters.push({ provider, account, counter, minutes, references, recent: samples, monitoring });
      }
    }
    return result;
  });
}

/** Only the selected window needs its reading history. Never apportion a combined series by the final share. */
export function readLimitShareCourse(ctx: AppContext, settings: LimitShareSettings, query: URLSearchParams, machine = MACHINE): LocalCourse | null {
  const db = ctx.sqlite;
  const rule = settings.rules.find(r => r.provider === query.get("provider") && r.account === query.get("account"));
  const counter = query.get("counter"), id = query.get("course");
  if (!rule?.reference || !counter || !id || id.startsWith("manual:") || !hasCapacityCycleResults(db)) return null;
  const { provider, account, reference } = rule;
  return withReadSnapshot(db, () => {
    const { ready, read } = publishedWindows(ctx, provider);
    if (!ready(account) || !ready(reference) || !limitWindowsReady(db, provider, account, counter)) return null;
    const row = db.query("SELECT * FROM capacity_cycle_results WHERE provider=? AND account=? AND counter=? AND window_id=?")
      .get(provider, account, counter, id) as CapacityCycleResultRow | null;
    const w = row && read(row);
    if (!w) return null;
    const scope = { machine, machines: knownMachines(db) };
    const sample = localSample(w, scope);
    if (sample.local === null || !sample.plan) return null;
    try {
      const sums = readWindowSums(db, provider, account, counter, [w], ["cycle", "readings"]).get(id);
      if (!sums || sums.cycle.usage.events !== w.usage.events || sums.cycle.sources.length !== w.sources.length
        || sums.cycle.sources.some((s, i) => s.name !== w.sources[i]?.name || s.events !== w.sources[i]?.events)) return null;
      const local = sums.cycle.sources.map(s => localSource(s.name, scope));
      const course = pairedCourse(w, sums.readings, local);
      const last = course.at(-1);
      if (!last || last[0] !== Date.parse(sample.through) || Math.abs(last[1] - sample.local) > 1e-8 * Math.max(1, sample.local)) return null;
      last[1] = sample.local;
      return { ...sample, course };
    } catch (error) {
      if (error instanceof WindowUsagePreparing) return null;
      throw error;
    }
  });
}

function pairedCourse(w: CodexComparisonWindow, readings: WindowReadingSums[], local: boolean[]): LocalCourse["course"] {
  const start = Date.parse(w.start), end = Date.parse(w.end);
  const combined = local.every(Boolean);
  const key = w.usage.api_normalized === undefined ? "api_standard" : "api_normalized";
  // Whole-cycle sums also contain calls before an unconfirmed start. Per-source sums are already paired.
  let base = w.start_basis === "reset" ? 0 : null;
  const totals = new Map<number, number>();
  const course: LocalCourse["course"] = [];
  for (const reading of readings) {
    const time = Date.parse(reading.ts);
    if (time < start || time > end) continue;
    let amount = 0;
    if (combined) {
      if (time === start && base === null) base = reading.usage[key];
      if (base === null) return [];
      amount = reading.usage[key] - base;
    } else {
      for (const [index, value] of reading.source_totals ?? []) if (local[index]) totals.set(index, value);
      for (const value of totals.values()) amount += value;
    }
    const previous = course.at(-1);
    if (!Number.isFinite(time) || !Number.isFinite(amount) || amount < 0 || previous && (time < previous[0] || amount < previous[1])) return [];
    if (previous?.[0] === time) previous[1] = amount;
    else course.push([time, amount]);
  }
  return course.length > 1 && (combined || totals.size) ? course : [];
}

export async function handleLimitShares(ctx: AppContext, req: Request, root = localStateRoot()): Promise<Response> {
  const error = (message: string, status = 400) => Response.json({ error: message }, { status });
  try {
    if (req.method === "GET") {
      const query = new URL(req.url).searchParams, settings = readLimitShareSettings(root);
      return Response.json(query.has("course") ? readLimitShareCourse(ctx, settings, query) : readLimitShares(ctx, settings));
    }
    if (req.method !== "POST") return error("Method not allowed", 405);
    const edit = await req.json().catch(() => null) as LimitShareEdit;
    if (!validRule(edit) || typeof edit.partial !== "boolean" || typeof edit.revision !== "string")
      return error("Invalid account or reference");
    const stored = readLimitShareSettings(root);
    if (edit.revision !== stored.revision) return error("Ustawienia zmieniły się. Odśwież dane przed zapisem.", 409);
    const { provider, account, reference } = edit;
    const rules = stored.rules.filter(r => r.provider !== provider || r.account !== account);
    if (edit.partial) {
      const subjects = capacityCycleSubjects(ctx);
      if (subjects.get(account) !== provider || reference && subjects.get(reference) !== provider)
        return error("Wybierz konta tego samego dostawcy.");
      if (rules.some(r => r.provider === provider && (r.reference === account || r.account === reference)))
        return error("Konto częściowe nie może być kontem referencyjnym.", 409);
      rules.push({ provider, account, reference });
    }
    return Response.json(saveSettings(root, rules));
  } catch {
    return error("Nie udało się odczytać lub zapisać ustawień udziału w limicie.", 503);
  }
}
