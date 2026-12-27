import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { home, MACHINE } from "../../config/paths";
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
