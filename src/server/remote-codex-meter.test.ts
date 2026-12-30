import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Database } from "../db/sqlite";
import { createProbeCollection } from "../db/probe-facts";
import { ingestGaugesAsync } from "../ingest/gauges";
import { compactProbeLine } from "../providers/core/journal-compact";
import { createCodexSchema, createTestDatabase } from "../sync/test-support";
import { removeTestFixture } from "../test-cleanup";
import { buildRoster } from "../web/lib/roster";
import type { RosterResponse } from "../web/lib/api";
import { advanceAccountPeriods } from "./account-period-feed";
import { probeTargets } from "./account-probes";
import { rememberedCodexAccounts, resolveCodexDiscovery } from "./codex-discovery";
import { handleAccounts, handleRoster, type AppContext } from "./api";
import { currentRegistry } from "./current/registry";
import { publishCurrentBatch } from "./current/store";
import { buildEraIndex } from "./eras";
import { fixtureCodexRateCard, prepareCodexLedgerFixture } from "./codex-ledger.fixture";
import { createRosterFallback } from "./roster-fallback";
import { fillUsageLedgerFixture } from "./usage-ledger.fixture";
import { prepareLimitWindowsFixture } from "./limit-windows.fixture";
import { prepareWindowUsageFixture } from "./window-usage.fixture";

test("a laptop without a local login shows the desktop's imported Codex meter before usage totals are ready", async () => {
  const { directory, dbPath } = createTestDatabase();
  const archiveRoot = path.join(directory, "archive");
  const machine = "DESKTOP", login = "fixture", subject = "remote-seat";
  const source_home = "C:/Users/fixture/.codex-work";
  const sources = [{ vendor: "codex", machine, login, source_home, home: path.join(archiveRoot, "codex", "DESKTOP-fixture-work") }];
  const accounts = { version: 2, sources, subscriptions: [] };
  const now = Date.now(), at = (offset: number) => new Date(now + offset).toISOString();
  const journal = path.join(archiveRoot, "gauges", "DESKTOP-fixture", "probe_windows.jsonl");
  const reading = (ts: string, percent: number, reset: string) => createProbeCollection([{
    provider: "codex", subject, raw_subject: subject, machine, login, source_home, ts, plan: "prolite",
    kind: "primary", limit_group: "codex", window_minutes: 10080, reported_percent_side: "used",
    used_percent: percent, resets_at: reset, extra: JSON.stringify({ home: source_home,
      codex_account: JSON.stringify({ subscription: subject, machine, login, home: source_home,
        key: "account:fixture", account_id: "fixture", email: "work@example.test" }) }),
  }])[0]!;
  const db = new Database(dbPath);
  try {
    createCodexSchema(dbPath);
    fs.mkdirSync(path.dirname(journal), { recursive: true });
    const first = reading(at(-660_000), 42, at(-600_000)), latest = reading(at(-60_000), 93, at(7 * 86_400_000 - 600_000));
    fs.writeFileSync(journal, compactProbeLine(crypto.randomUUID(), first, null).line + "\n");
    const sync = async () => {
      const result = await ingestGaugesAsync({ atlasPath: dbPath, archiveRoot, ownStore: "LAPTOP-fixture", force: false });
      expect(result.rows).toBe(1);
      const physical = { archiveRoot, defaultLogin: login, configRoot: directory };
      for (let i = 0; !advanceAccountPeriods(db, { ...physical, declarations: sources }).done; i++)
        if (i >= 10) throw new Error("Remote account periods did not settle");
      for (let i = 0; i < 30; i++) {
        if (!publishCurrentBatch(db, currentRegistry([]), at(0), 32, accounts, physical)) return;
      }
      throw new Error("Remote meter publication did not settle");
    };
    const ctx = { sqlite: db, accounts, codexDiscovery: { accounts: [], profiles: [] },
      homeToSubId: new Map(), subIdToHomes: new Map(), eras: buildEraIndex([]), eraErrors: [],
      rateCards: fixtureCodexRateCard({ version: 2, currency: "USD", unit: "per 1M", vendors: {} }),
      cycles: { windows: [] }, plans: {}, plansCatalog: { provider_groups: [] }, claudeGauge: {}, grokGauge: {} } as unknown as AppContext;
    await sync();
    fillUsageLedgerFixture(db, ctx.rateCards);
    prepareCodexLedgerFixture(db, ctx.rateCards, ctx.homeToSubId, sources);
    prepareLimitWindowsFixture(db, { sources });
    const finishTotals = () => prepareWindowUsageFixture(db, { rateCards: ctx.rateCards, claudeGauge: {}, manualCapacity: () => [], cycles: { windows: [] } });
    finishTotals();
    const url = new URL("http://localhost/api/roster?window=10080");
    const fallback = createRosterFallback();
    const ready = await fallback.respond(url.href, dbPath, await handleRoster(ctx, url));
    expect(ready.headers.get("X-Analysis")).toBeNull();
    const previous = await ready.json() as RosterResponse;
    const old = previous.accounts.find(row => row.id === subject)!;
    expect(old.live?.used_percent).toBe(42);
    fs.appendFileSync(journal, compactProbeLine(crypto.randomUUID(), latest, first).line + "\n");
    await sync();
    prepareLimitWindowsFixture(db, { sources });
    const before = db.query("SELECT total_changes() n").get();
    for (const cache of [fallback, createRosterFallback()]) {
      const response = await cache.respond(url.href, dbPath, await handleRoster(ctx, url));
      expect(response.headers.get("X-Analysis")).toBe("stale");
      const body = await response.json() as RosterResponse;
      const row = body.accounts.find(entry => entry.id === subject)!;
      expect(row.live).toMatchObject({ machine, ts: at(-60_000), used_percent: 93, window_minutes: 10080 });
      expect(row.has_gauge).toBe(true);
      expect(buildRoster(body).find(entry => entry.id === subject)).toMatchObject({ active: true, usedPercent: 93, calls: null });
    }
    const remembered = resolveCodexDiscovery([], [], rememberedCodexAccounts(db), "LAPTOP");
    expect(remembered.accounts.map(account => account.id)).toEqual([subject]);
    for (const codexDiscovery of [undefined, ctx.codexDiscovery, remembered]) {
      const receiver = { ...ctx, codexDiscovery };
      expect(probeTargets(receiver)).toEqual([]);
      const list = await handleAccounts(receiver).json();
      expect(list.subscriptions.find((row: { id: string }) => row.id === subject)).toMatchObject({
        has_gauge: true, has_events: false, windows: [10080], limit_ids: ["codex"],
      });
    }
    expect(db.query("SELECT total_changes() n").get()).toEqual(before);
    finishTotals();
    const settled = await fallback.respond(url.href, dbPath, await handleRoster(ctx, url));
    expect(settled.headers.get("X-Analysis")).toBeNull();
    expect(buildRoster(await settled.json() as RosterResponse).find(entry => entry.id === subject))
      .toMatchObject({ active: true, usedPercent: 93, readAt: at(-60_000) });
  } finally {
    db.close(true);
    removeTestFixture(directory, { recursive: true, force: true });
  }
});
