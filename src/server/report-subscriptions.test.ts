import { expect, test } from "bun:test";
import { Database } from "../db/sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { applyDrizzleMigrations } from "../db/migrate";
import { ACCOUNT_PERIODS, PLAN_PERIODS, recordPeriodReading, replaceObservedPeriods } from "../db/period-store";
import { ARCHIVE_LOGICAL_ROOT } from "../config/paths";
import type { AppContext } from "./app-context-types";
import { handleAccounts, type AccountEntry } from "./api-accounts";
import { handlePlans } from "./api-plan-settings";
import { distinctSubscriptions, resolveAccountScope } from "./account-scope";
import { detectedSubscriptions, providerOfSubscription, reportSubscriptions } from "./report-subscriptions";
import { resolveCodexDiscovery } from "./codex-discovery";
import { WINDOW_SCREENS } from "./window-screens";
import { prepareUsageRegisters } from "./usage-register.fixture";
import { currentRegistry } from "./current/registry";
import { publishCurrentBatch } from "./current/store";
import { buildAccountResolver } from "./account-resolver";
import { observedPeriods } from "./account-periods";

test("the same automatic list supports all usage providers and rejects a provider name without a Claude identity", () => {
  const vendors = ["codex", "claude", "gemini", "grok", "glm"];
  const periods = observedPeriods([...vendors.map(provider => ({ provider, subject: provider + "/desktop", value: provider + "-seen" })),
    { provider: "claude", subject: "claude/placeholder", value: "claude" },
  ].map(row => ({ ...row, ts: "2026-11-02T09:00:00Z" })));
  const ctx = { resolver: buildAccountResolver(periods), accounts: { subscriptions: [] } } as unknown as AppContext;
  expect(detectedSubscriptions(ctx)).toHaveLength(vendors.length);
  for (const vendor of vendors) {
    const account = vendor + "-seen";
    expect(providerOfSubscription(ctx, account.toUpperCase())).toBe(vendor);
    const url = new URL("http://local/api/window-projects?account=" + account + "&from=2026-11-02T09:00:00Z&until=2026-11-02T10:00:00Z");
    expect(WINDOW_SCREENS[url.pathname]!.scope(url, ctx)).toMatchObject({ provider: vendor, account });
  }
  expect(providerOfSubscription(ctx, "claude")).toBeNull();
});

test("the same profile can change logins without lending its earlier usage to the new account", async () => {
  const sqlite = new Database(":memory:");
  try {
    applyDrizzleMigrations(drizzle(sqlite));
    const home = ARCHIVE_LOGICAL_ROOT + "/codex/desktop-editor";
    const before = "2026-11-02T09:00:00.000Z", after = "2026-11-02T09:01:00.000Z";
    const login = resolveCodexDiscovery([{ home, login: "editor", machine: "desktop", error: null,
      identity: { key: "account:b", account_id: "b", email: "shared@example.test" } }], []);
    const id = login.accounts[0]!.id;
    const accounts = { version: 2, subscriptions: [{ id: "first", vendor: "codex", account: "shared@example.test" }], sources: [] };
    const original = JSON.stringify(accounts);
    const ctx = { sqlite, accounts, codexDiscovery: login, rateCards: { version: 1, unit: "per 1M", currency: "USD", vendors: {} },
      plans: {}, plansCatalog: { provider_groups: [] },
      homeToSubId: new Map(), subIdToHomes: new Map([["first", [home]], [id, [home]]]) } as unknown as AppContext;
    expect(providerOfSubscription(ctx, id)).toBe("codex");
    const source = { provider: "codex", subject: "codex/desktop-editor" };
    recordPeriodReading(sqlite, ACCOUNT_PERIODS, { ...source, ts: before, value: "first" });
    recordPeriodReading(sqlite, ACCOUNT_PERIODS, { ...source, ts: after, value: id });
    recordPeriodReading(sqlite, PLAN_PERIODS, { provider: "codex", subject: id, ts: after, value: "prolite" });
    sqlite.exec("CREATE TABLE events (id INTEGER PRIMARY KEY,home TEXT,path TEXT,ts TEXT,model TEXT,in_tok INTEGER,cached_in INTEGER,cache_write INTEGER,out_tok INTEGER)");
    const add = sqlite.query("INSERT INTO events(home,path,ts,model,in_tok,cached_in,cache_write,out_tok) VALUES (?,?,?,'fixture',100,0,0,20)");
    add.run(home, "a.jsonl", before);
    add.run(home, "b.jsonl", after);
    add.run(home, "c.jsonl", "2026-11-02T09:03:00.000Z");
    prepareUsageRegisters(sqlite, ctx.rateCards);
    for (let step = 0; publishCurrentBatch(sqlite, currentRegistry(accounts.subscriptions), after, 64, accounts); step++)
      if (step > 100) throw new Error("fixture projection did not settle");
    const changes = sqlite.query("SELECT total_changes() n").get();
    const url = new URL("http://local/api/windows?account=" + id);
    for (const active of [true, false]) {
      if (!active) ctx.codexDiscovery = undefined;
      expect(reportSubscriptions(ctx).map(row => row.id)).toEqual(["first", id]);
      expect(distinctSubscriptions(ctx).map(row => row.id)).toEqual(["first", id]);
      expect(resolveAccountScope(ctx, id)?.vendor).toBe("codex");
      expect(WINDOW_SCREENS[url.pathname]!.scope(url, ctx)).toMatchObject({ provider: "codex", account: id });
      const plans = await handlePlans(ctx, new URL("http://local/api/plans?as_of=2026-11-03")).json();
      expect(plans.rows.find((row: { subscription: string }) => row.subscription === id)?.plan_on_day).toMatchObject({ basis: "observed", plan: "prolite" });
      const list = (await handleAccounts(ctx).json()).subscriptions as AccountEntry[];
      expect(list.filter(s => s.id === id)).toHaveLength(1);
      expect(list.find(s => s.id === id)).toMatchObject({ has_events: true, event_rows: 2, first_event_ts: after });
      expect(list.find(s => s.id === "first")).toMatchObject({ has_events: true, event_rows: 1, last_event_ts: before });
    }
    expect(sqlite.query("SELECT total_changes() n").get()).toEqual(changes);
    expect(JSON.stringify(accounts)).toBe(original);
    replaceObservedPeriods(sqlite, ACCOUNT_PERIODS, source.provider, source.subject, []);
    expect(detectedSubscriptions(ctx)).toEqual([]);
    expect(providerOfSubscription(ctx, id)).toBeNull();
  } finally { sqlite.close(); }
});
