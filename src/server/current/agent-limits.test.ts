import { afterEach, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { localStateRoot } from "../../config/local-identity";
import { home, MACHINE } from "../../config/paths";
import { CAPACITY_CYCLE_RESULTS_SQL } from "../../db/capacity-cycle-results";
import { capacityCycleConfiguration, capacityCycleStateKey } from "../capacity-cycle-producer";
import { readOnboarding, saveOnboarding } from "../../config/onboarding";
import { Database } from "../../db/sqlite";
import { createFetchHandler, type AppContext } from "../api";
import { resolveCodexDiscovery } from "../codex-discovery";
import { resolveVendorDiscovery } from "../vendor-discovery";
import { currentConfigFingerprint, currentRegistry } from "./registry";
import type { StoredLimit } from "./store";

const route = "/api/ai/v1/limits";
const connections: Database[] = [];
afterEach(() => connections.splice(0).forEach(db => db.close(true)));
let shareFile: string | undefined;
afterEach(() => {
  if (shareFile) fs.unlinkSync(shareFile);
  shareFile = undefined;
});

function fixture(extra = 0) {
  const sqlite = new Database(":memory:");
  connections.push(sqlite);
  // Deliberately no history, job queues, probe tables or credentials.
  sqlite.exec(`CREATE TABLE current_projection_state(id INTEGER PRIMARY KEY, schema_version, generation,
    probe_revision, published_probe_revision, config_fingerprint, generated_at, error_code);
    CREATE TABLE current_probe_subjects(provider TEXT, subject TEXT, data TEXT, PRIMARY KEY(provider,subject));`);
  const subscriptions = [
    { vendor: "codex", id: "private@example.test", label: "private note", account: "private@example.test" },
    { vendor: "codex", id: "second" }, { vendor: "claude", id: "third" },
    { vendor: "gemini", id: "missing" },
    ...Array.from({ length: extra }, (_, i) => ({ vendor: "codex", id: "unknown-" + i })),
  ];
  const accounts = { version: 2 as const, subscriptions, sources: [] };
  const now = Date.now(), at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const fingerprint = currentConfigFingerprint(currentRegistry(subscriptions), []);
  sqlite.query("INSERT INTO current_projection_state VALUES(1,2,1,1,1,?,?,NULL)").run(fingerprint, at(-1));
  const limit = (overrides: Partial<StoredLimit>): StoredLimit => ({
    key: "private key", machine: "private machine", kind: "primary", group: "codex", scope: null,
    window_minutes: 10080, plan: "prolite", measured_at: at(-2), resets_at: at(30),
    used_percent: 28.5, remaining_percent: 71.5, allowance: 200, used: 57, remaining: 143,
    rate_limit_reached: false, basis: "measured", conflicting: false, ...overrides,
  });
  const save = (index: number, limits: StoredLimit[]) => {
    const { vendor, id } = subscriptions[index]!;
    sqlite.query("INSERT INTO current_probe_subjects VALUES(?,?,?)").run(vendor, id, JSON.stringify({
      limits, limits_truncated: false, latest_error: null, clock_warning: false, __health: { error: "private token" },
    }));
  };
  save(0, [limit({}), limit({ window_minutes: 300, measured_at: at(-20), resets_at: null }),
    limit({ window_minutes: 43200, plan: "free", measured_at: at(-90), resets_at: at(-1) })]);
  save(1, [limit({ plan: "private", scope: "private@example.test", group: "private", kind: "private",
    conflicting: true }), limit({ measured_at: at(9), window_minutes: null })]);
  save(2, [limit({ kind: "weekly_all", group: "weekly", window_minutes: null, plan: "max-20x" }),
    limit({ kind: "weekly_scoped", group: "weekly", scope: "Fable", window_minutes: null, plan: "max-20x" })]);
  for (let i = 4; i < subscriptions.length; i++) save(i, [limit({}), limit({ window_minutes: 300 })]);
  const local = { machine: MACHINE, login: "private login", error: null, email: null };
  const codexDiscovery = resolveCodexDiscovery([".codex", ".codex-mr", ".codex-pat"].map((folder, i) => ({
    ...local, home: home(folder), identity: { key: i === 2 ? "pat" : "shared", email: null, account_id: i === 2 ? "pat" : "shared" },
  })), [{ id: subscriptions[0]!.id, account: "shared" }, { id: "second", account: "pat" }], [], MACHINE);
  const vendorDiscovery = resolveVendorDiscovery([{ ...local, home: home(".claude"), vendor: "claude", surface: "claude-code",
    key: "private claude", email: "private@example.test", plan: "max-20x" }],
    [{ vendor: "claude", id: "third", account: "private@example.test" }], [], MACHINE);
  const ctx = { sqlite, accounts, codexDiscovery, vendorDiscovery, eraErrors: [], homeConflict: null,
    scanCodexProfiles: () => { throw Error("unexpected rescan"); } } as unknown as AppContext;
  const handle = createFetchHandler(ctx);
  const get = (url = route, init?: RequestInit) => handle(new Request("http://localhost" + url, init));
  return { sqlite, ctx, handle, get };
}

function sharedFixture(minutes = 10080) {
  const f = fixture();
  const { sqlite, ctx } = f;
  const reference = "ref-private@example.test", account = "second";
  const rule = { provider: "codex", account, reference };
  const file = path.join(localStateRoot(), "limit-shares.json");
  expect(path.dirname(file)).toBe(path.join(process.env.TOKENATLAS_TEST_ROOT!, "state"));
  const settings = JSON.stringify({ schema: 1, revision: "private-revision", rules: [rule] });
  fs.writeFileSync(file, settings, { flag: "wx" });
  shareFile = file;
  Object.assign(ctx, { plans: {}, plansCatalog: { provider_groups: [] }, cycles: {} });
  sqlite.exec(CAPACITY_CYCLE_RESULTS_SQL);
  sqlite.exec("CREATE TABLE limit_window_state(provider,account,scope,status); CREATE TABLE probe_source_tuples(machine)");
  sqlite.query("INSERT INTO probe_source_tuples VALUES (?)").run(MACHINE);
  const counter = JSON.stringify(["codex", "codex", minutes]);
  const now = Date.now(), at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const start = at(minutes === 300 ? -100 : -8000), reset = at(minutes === 300 ? 200 : 2080), through = at(-2);
  const limit = { kind: "primary", group: "codex", scope: null, plan: "prolite", window_minutes: minutes,
    measured_at: through, resets_at: reset, used_percent: 18, remaining_percent: 82 };
  const setReading = (patch: Partial<StoredLimit> = {}) => sqlite.query("UPDATE current_probe_subjects SET data=? WHERE subject=?")
    .run(JSON.stringify({ limits: [{ ...limit, ...patch }] }), account);
  setReading();
  for (const id of [account, reference]) {
    sqlite.query("INSERT INTO limit_window_state VALUES ('codex',?,?,'ready')").run(id, counter);
    sqlite.query("INSERT INTO capacity_cycle_result_state VALUES (?,?)").run(capacityCycleStateKey("codex", id),
      capacityCycleConfiguration(ctx, "codex", id, []));
  }
  function publish(id: string, value: number, unpriced = 0, plan = "prolite") {
    const ref = id === reference, pp = ref ? 100 : 18;
    const usage = { events: 3, unpriced_events: unpriced, api_normalized: value, api_standard: value * 2 };
    const w = { id: "private-window", account: id, window_minutes: minutes, plan,
      plan_detail: { status: "resolved", multiplier: plan === "prolite" ? 5 : 20 },
      start: ref ? at(-9920 - minutes) : start, reset: ref ? at(-9920) : reset, end: ref ? at(-9921) : through,
      start_percent: 0, end_percent: pp, observed_pp: pp, start_basis: "reset",
      usage, sources: [{ ...usage, name: "codex/" + MACHINE + "-private-profile" }] };
    sqlite.query(`INSERT OR REPLACE INTO capacity_cycle_results(provider,account,counter,window_id,start_ts,end_ts,window_minutes,dirty,body)
      VALUES ('codex',?,?,?,?,?,?,0,?)`).run(id, counter, w.id, w.start, w.reset, minutes, JSON.stringify(w));
  }
  publish(account, 120);
  publish(reference, 1000);
  const pat = (body: { accounts: { profiles: string[]; limits: unknown[] }[] }) =>
    body.accounts.find(a => a.profiles.includes("Codex PAT"))!.limits[0];
  const read = async () => pat(await (await f.get()).json());
  return { ...f, account, reference, settings, file, publish, pat, read, setReading, start, through, at };
}

test("shared account over loopback uses a single published snapshot and keeps settings and database untouched", async () => {
  const { sqlite, handle, pat, start, through, settings, file } = sharedFixture();
  sqlite.exec("PRAGMA query_only=ON");
  const changes = () => sqlite.query("SELECT total_changes() n").get();
  const before = changes(), modified = fs.statSync(file).mtimeMs;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handle });
  try {
    const url = new URL(route, server.url);
    expect(url.port).not.toBe("7331");
    const elapsed: number[] = [];
    for (let i = 0; i < 21; i++) {
      const beforeGet = performance.now();
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
      expect(response.status).toBe(200);
      const raw = await response.text();
      if (i) elapsed.push(performance.now() - beforeGet);
      expect(raw).not.toMatch(/private|@|\.codex|api_normalized|api_standard|machine|second|\.json/i);
      expect(pat(JSON.parse(raw))).toMatchObject({
        source: "provider_meter", kind: "primary", group: "codex", window_minutes: 10080, used_percent: 18, remaining_percent: 82,
        own_estimated_percent: 12, other_estimated_percent: 6,
        share: { status: "estimated", reason: null, source: "published_local_traffic_and_reference", window_start: start, through },
      });
    }
    expect(changes()).toEqual(before);
    expect(fs.readFileSync(file, "utf8")).toBe(settings);
    expect(fs.statSync(file).mtimeMs).toBe(modified);
    elapsed.sort((a, b) => a - b);
    console.info("agent share smoke", url.origin, "GET x21 200, own 12 / other 6 / remaining 82, no writes, warm median / p95 ms",
      elapsed[9]!.toFixed(2), elapsed[18]!.toFixed(2));
  } finally { await server.stop(true); }
});

test("a five-hour meter needs its own reference and respects disabled history access", async () => {
  const { ctx, read, file, account } = sharedFixture(300);
  expect(await read()).toMatchObject({ window_minutes: 300, own_estimated_percent: 12, other_estimated_percent: 6 });
  fs.writeFileSync(file, JSON.stringify({ schema: 1, revision: "fixture", rules: [{ account, provider: "codex", reference: null }] }));
  expect(await read()).toMatchObject({ share: { reason: "missing_reference" }, remaining_percent: 82 });
  ctx.dbPath = path.join(process.env.TOKENATLAS_TEST_ROOT!, "share-access", "fixture.sqlite");
  const state = readOnboarding(ctx.dbPath);
  state.required = false;
  state.confirmedAt = new Date().toISOString();
  state.access.accountLimits = true;
  saveOnboarding(ctx.dbPath, state);
  expect(await read()).toMatchObject({ share: { reason: "local_history_disabled" }, own_estimated_percent: null, remaining_percent: 82 });
});

test("shares never clamp conflicts, mix plans or attribute unpriced traffic to other users", async () => {
  const { publish, account, reference, read, sqlite } = sharedFixture();
  const unavailable = async (reason: string) => expect(await read()).toMatchObject({
    own_estimated_percent: null, other_estimated_percent: null, used_percent: 18, remaining_percent: 82,
    share: { status: "unavailable", reason },
  });
  for (const amount of [220, 185]) {
    publish(account, amount);
    await unavailable("estimate_exceeds_reading");
  }
  publish(account, 120, 1);
  await unavailable("incomplete_pricing");
  publish(account, 120, 3);
  await unavailable("no_priced_traffic");
  publish(account, 120);
  publish(reference, 1000, 1);
  await unavailable("incomplete_pricing");
  publish(reference, 1000, 0, "pro");
  await unavailable("reference_mismatch");
  sqlite.query("UPDATE capacity_cycle_results SET dirty=1 WHERE account=?").run(reference);
  await unavailable("missing_reference");
});

test("the limits endpoint returns a monitored zero without inferring one from unpriced calls", async () => {
  const { sqlite, account, read, start, through, publish } = sharedFixture();
  sqlite.exec("CREATE TABLE account_periods (id INTEGER PRIMARY KEY,provider,source,from_ts,until_ts,account,origin,first_seen,last_seen,readings,evidence)");
  sqlite.query("INSERT INTO account_periods VALUES (1,'codex',?,?,NULL,?,'observed',?,?,10,'probe')")
    .run("codex/" + MACHINE + "-profile", start, account, start, through);
  sqlite.query("UPDATE capacity_cycle_results SET body=json_patch(body,?) WHERE account=?").run(JSON.stringify({
    first_probe: { ts: start, percent: 0 }, probes: 10, meter_sources: ["probe"], sources: [],
    usage: { events: 0, unpriced_events: 0, api_normalized: 0, api_standard: 0 }, cycle_usage: { events: 0 },
    unpaired_events: 0, evidence: { sources: [], declared_sources: [], excluded_events: { plan: 0, reset: 0, counter: 0 } },
  }), account);
  expect(await read()).toMatchObject({ own_estimated_percent: 0, other_estimated_percent: 18,
    share: { source: "monitored_no_local_calls" } });
  publish(account, 0, 3);
  expect(await read()).toMatchObject({ own_estimated_percent: null, share: { reason: "no_priced_traffic" } });
});

test("only the same fresh, open, unscoped meter reading can receive a share", async () => {
  const { setReading, at, read, sqlite, file } = sharedFixture();
  const check = async (change: Partial<StoredLimit>, reason: string) => {
    setReading(change);
    expect(await read()).toMatchObject({ own_estimated_percent: null, other_estimated_percent: null, share: { reason } });
  };
  await check({ window_minutes: 300 }, "missing_counter");
  await check({ scope: "Fable" }, "unsupported_counter");
  await check({ group: "codex_bengalfox" }, "unsupported_counter");
  await check({ plan: "pro" }, "plan_mismatch");
  await check({ resets_at: at(65) }, "window_mismatch");
  setReading({ measured_at: at(-3), resets_at: at(2081) });
  expect(await read()).toMatchObject({ own_estimated_percent: 12, other_estimated_percent: 6 });
  await check({ used_percent: 19, remaining_percent: 81 }, "reading_mismatch");
  await check({ remaining_percent: 78 }, "reading_mismatch");
  await check({ measured_at: at(-25) }, "stale");
  await check({ resets_at: at(-1) }, "expired");
  expect(await read()).toMatchObject({ remaining_percent: null });
  fs.writeFileSync(file, "broken private settings");
  await check({}, "shares_unavailable");
  expect(await read()).toMatchObject({ used_percent: 18, remaining_percent: 82 });
  sqlite.exec("UPDATE current_projection_state SET probe_revision=2");
  await check({}, "snapshot_not_ready");
});

test("a stale or partial paired sample cannot assign unobserved consumption to others", async () => {
  const { sqlite, read, account, at } = sharedFixture();
  const update = (patch: object) => sqlite.query("UPDATE capacity_cycle_results SET body=json_patch(body,?) WHERE account=?")
    .run(JSON.stringify(patch), account);
  update({ end: at(-20) });
  expect(await read()).toMatchObject({ own_estimated_percent: null, other_estimated_percent: null, share: { reason: "stale_sample" } });
  update({ end: at(-1), start_basis: "partial", start_percent: 4, observed_pp: 14 });
  expect(await read()).toMatchObject({ own_estimated_percent: null, other_estimated_percent: null, share: { reason: "partial_window" } });
  update({ cycle_start: at(-1.5) });
  expect(await read()).toMatchObject({ share: { reason: "reading_mismatch" } });
});

test("one loopback GET returns only public fields and all prepared counters, with no writes", async () => {
  const { sqlite, handle, get } = fixture();
  sqlite.exec("PRAGMA query_only=ON");
  const before = sqlite.query("SELECT total_changes() n").get();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handle });
  try {
    const response = await fetch(new URL(route, server.url));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const raw = await response.text();
    expect(raw).not.toMatch(/private|@|\.codex|\.claude|login|machine|token|cost|account_id|fingerprint/i);
    const body = JSON.parse(raw);
    expect(body).toMatchObject({ schema_version: 1, status: "ready" });
    expect(body.accounts).toHaveLength(4);
    const [main, pat, claude] = ["Codex Main", "Codex PAT", "Claude"].map(name =>
      body.accounts.find((a: { profiles: string[] }) => a.profiles.includes(name)));
    expect(main.profiles).toEqual(["Codex Main", "Codex MR"]);
    expect(main.plan).toBe("codex-pro-5x");
    expect(main.limits).toHaveLength(3);
    expect(main.limits[0]).toMatchObject({ freshness: "fresh", used_percent: 28.5, remaining_percent: 71.5, used: 57, remaining: 143 });
    expect(main.limits[1]).toMatchObject({ freshness: "stale", used_percent: 28.5, resets_at: null, window_minutes: 300 });
    expect(main.limits[2]).toMatchObject({ freshness: "expired", used_percent: null, remaining_percent: null, used: null,
      remaining: null, allowance: null, rate_limit_reached: null, window_minutes: 43200 });
    expect(pat.plan).toBeNull();
    expect(pat.limits[0]).toMatchObject({ freshness: "conflict", plan: null, scope: "unknown", used: null });
    expect(pat.limits[1]).toMatchObject({ freshness: "clock-skew", remaining_percent: null, window_minutes: null });
    expect(claude.plan).toBe("claude-max-20x");
    expect(claude.limits[1]).toMatchObject({ scope: "Fable", window_minutes: 10080 });
    expect(body.accounts.find((a: { provider: string }) => a.provider === "gemini"))
      .toMatchObject({ profiles: [], limits: [], plan: null });
    expect((await (await get("/api/bootstrap")).json()).data.subscriptions.find((s: { id: string }) =>
      s.id === "private@example.test").limits).toHaveLength(2);
    expect(sqlite.query("SELECT total_changes() n").get()).toEqual(before);
  } finally { server.stop(true); }
});

test("registry and profile IDs use the same trimming and case rules without merging distinct accounts", async () => {
  const { ctx, get } = fixture();
  ctx.accounts.subscriptions[1]!.id = "  SECOND ";
  ctx.codexDiscovery!.accounts[1]!.id = " Second ";
  const body = await (await get()).json();
  expect(body.status).toBe("ready");
  expect(body.accounts).toHaveLength(4);
  expect(new Set(body.accounts.map((a: { account_ref: string }) => a.account_ref)).size).toBe(4);
  expect(body.accounts.find((a: { profiles: string[] }) => a.profiles.includes("Codex PAT"))?.provider).toBe("codex");
});

test("Codex window lengths are independent of slot and stale-only plans are not current", async () => {
  const { sqlite, get } = fixture();
  const save = sqlite.query("UPDATE current_probe_subjects SET data=? WHERE provider='codex' AND subject='second'");
  const at = (age: number) => new Date(Date.now() - age * 60_000).toISOString();
  const sample = { group: "codex", scope: null, plan: "pro", measured_at: at(1), resets_at: null,
    used_percent: 5, remaining_percent: 95, used: null, remaining: null, allowance: null,
    rate_limit_reached: false, machine: "private host", extra: "C:/private/secret" };
  const weekly = { ...sample, kind: "primary", window_minutes: 10080 };
  const session = { ...sample, kind: "secondary", window_minutes: 300, used_percent: 100, remaining_percent: 0, rate_limit_reached: true };
  save.run(JSON.stringify({ limits: [weekly, session] }));
  const pat = async () => (await (await get()).json()).accounts.find((a: { profiles: string[] }) => a.profiles.includes("Codex PAT"));
  const account = await pat();
  expect(account.plan).toBe("codex-pro-20x");
  expect(account.limits[0]).toMatchObject({ window_minutes: 10080, remaining_percent: 95, freshness: "fresh" });
  expect(account.limits[1]).toMatchObject({ window_minutes: 300, remaining_percent: 0, rate_limit_reached: true, freshness: "fresh" });
  expect(JSON.stringify(account)).not.toMatch(/private|secret/);
  save.run(JSON.stringify({ limits: [{ ...session, measured_at: at(16) }] }));
  const stale = await pat();
  expect(stale.account_ref).toBe(account.account_ref);
  expect(stale.plan).toBeNull();
  expect(stale.limits[0]).toMatchObject({ plan: "codex-pro-20x", freshness: "stale", remaining_percent: 0 });
});

test("remembered, remote and ambiguous profiles cannot name a local account", async () => {
  const { ctx, get, sqlite } = fixture();
  const scan = ctx.codexDiscovery!.profiles;
  scan[0]!.machine = "remote-" + MACHINE;
  scan[1]!.home = home("other", ".codex-mr");
  scan.push({ ...scan[2]!, identity: scan[1]!.identity });
  sqlite.exec("UPDATE current_projection_state SET probe_revision=2");
  const body = await (await get()).json();
  expect(body.status).toBe("updating");
  for (const account of body.accounts) if (account.provider === "codex") expect(account.profiles).toEqual([]);
  ctx.eraErrors = ["private conflict"];
  const blocked = await (await get()).json();
  expect(blocked.status).toBe("error");
  for (const account of blocked.accounts) expect(account).toMatchObject({ declaration_conflict: true, limits: [], profiles: [] });
  ctx.eraErrors = [];
  sqlite.exec("UPDATE current_projection_state SET config_fingerprint='old'");
  for (const account of (await (await get()).json()).accounts) expect(account.limits).toEqual([]);
});

test("router rejects foreign requests, writes, parameters, unconfirmed, paused and disabled access", async () => {
  const { ctx, get } = fixture();
  for (const headers of [{ Host: "foreign.test" }, { Origin: "https://foreign.test" }, { "Sec-Fetch-Site": "cross-site" }] as HeadersInit[])
    expect((await get(route, { headers })).status).toBe(403);
  expect((await get(route, { method: "POST", headers: { "Content-Type": "application/json" } })).status).toBe(405);
  expect((await get(route + "?refresh=true")).status).toBe(400);
  ctx.dbPath = path.join(process.env.TOKENATLAS_TEST_ROOT!, "agent-limits", "fixture.sqlite");
  const state = readOnboarding(ctx.dbPath);
  expect((await get()).status).toBe(403);
  state.required = false;
  state.confirmedAt = new Date().toISOString();
  saveOnboarding(ctx.dbPath, state);
  expect((await get()).status).toBe(403);
  state.access.accountLimits = true;
  state.background.paused = true;
  saveOnboarding(ctx.dbPath, state);
  expect((await get()).status).toBe(403);
  state.background.paused = false;
  saveOnboarding(ctx.dbPath, state);
  expect((await get()).status).toBe(200);
});

test("unknown measurements, truncated lists and unavailable data stay explicit", async () => {
  const { sqlite, get } = fixture();
  sqlite.exec(`UPDATE current_probe_subjects SET data=json_set(data,'$.limits[0].measured_at','private',
    '$.limits_truncated',json('true')) WHERE provider='claude'`);
  const body = await (await get()).json();
  const claude = body.accounts.find((a: { provider: string }) => a.provider === "claude");
  expect(claude.limits_truncated).toBe(true);
  expect(claude.limits[0]).toMatchObject({ freshness: "unknown", measured_at: null, used_percent: null });
  sqlite.exec("UPDATE current_projection_state SET generated_at=NULL");
  const pending = await (await get()).json();
  expect(pending.status).toBe("initializing");
  for (const account of pending.accounts) expect(account.limits).toEqual([]);
  sqlite.exec("UPDATE current_projection_state SET generated_at='2026-01-01T00:00:00Z'; DROP TABLE current_probe_subjects");
  const unavailable = await get();
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ code: "snapshot_unavailable" });
});

test("24 accounts use indexed projection lookups without history or preparation", async () => {
  const { sqlite, get, ctx } = fixture(20);
  sqlite.exec("PRAGMA query_only=ON");
  const statements: string[] = [];
  ctx.sqlite = new Proxy(sqlite, { get(target, property) {
    if (property === "query") return (sql: string) => { statements.push(sql); return target.query(sql); };
    const value = Reflect.get(target, property);
    return typeof value === "function" ? value.bind(target) : value;
  } });
  expect((await get()).status).toBe(200);
  const lookups = statements.filter(sql => sql.includes("current_probe_subjects"));
  expect(lookups).toHaveLength(24);
  for (const sql of new Set(lookups)) {
    const plan = sqlite.query("EXPLAIN QUERY PLAN " + sql).all("codex", "second");
    expect(JSON.stringify(plan)).toContain("SEARCH current_probe_subjects");
  }
  ctx.sqlite = sqlite;
  const elapsed: number[] = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    const body = await (await get()).json();
    elapsed.push(performance.now() - start);
    expect(body.accounts).toHaveLength(24);
  }
  const warm = elapsed.slice(1).sort((a, b) => a - b);
  console.info("agent limits (ms), warm median / warm p95", ...[warm[9]!, warm[18]!].map(n => n.toFixed(2)));
  expect(warm[18]!).toBeLessThan(1000);
});
