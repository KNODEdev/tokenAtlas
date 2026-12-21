import fs from "node:fs";
import path from "node:path";
import type { AppContext } from "../../src/server/app-context-types";

export const FIXTURE_TIME = "2026-10-31T00:00:00.000Z";

/** Set every discovery root before importing modules that cache installation paths. */
export function isolatePreviewEnvironment(root: string): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("TOKENATLAS_") || /^(?:OneDrive|ONEDRIVE|OneDriveCommercial|OneDriveConsumer)$/.test(key)) delete process.env[key];
  }
  const directories = {
    TOKENATLAS_ARCHIVE: "archive", TOKENATLAS_CONFIG: "config", TOKENATLAS_LOCAL_STATE: "state",
    TOKENATLAS_SNAPSHOT_DIR: "snapshots", TOKENATLAS_TEMP_DIR: "scratch", USERPROFILE: "home", LOCALAPPDATA: "appdata",
  };
  for (const [key, folder] of Object.entries(directories)) {
    const directory = path.join(root, folder);
    fs.mkdirSync(directory, { recursive: true });
    process.env[key] = directory;
  }
  // Embedded fixture mode avoids looking up the installation's saved database selection.
  process.env.NODE_ENV = "test";
  process.env.TOKENATLAS_FROZEN_CONFIG = "1";
  process.env.TOKENATLAS_MACHINE = "SYNTHETIC";
  process.env.TOKENATLAS_LOGIN = "preview";
  process.env.TOKENATLAS_DB = path.join(root, "data", "fixture.sqlite");
  fs.mkdirSync(path.dirname(process.env.TOKENATLAS_DB), { recursive: true });
}

/** One small generated database, never a copy of an installation or source archive. */
export async function createOnboardingPreviewFixture(root: string, options: { metrics?: boolean } = {}) {
  isolatePreviewEnvironment(root);
  const [sqliteModule, orm, migrations, maps, eras, registry, store, periods, ledger, usage, probes, limits, windows, onboarding, router, setup] = await Promise.all([
    import("../../src/db/sqlite"), import("drizzle-orm/bun-sqlite"), import("../../src/db/migrate"),
    import("../../src/server/app-context"), import("../../src/server/eras"), import("../../src/server/current/registry"),
    import("../../src/server/current/store"), import("../../src/db/period-store"), import("../../src/server/codex-ledger.fixture"),
    import("../../src/server/usage-register.fixture"), import("../../src/server/probe-reader.fixture"),
    import("../../src/server/limit-windows.fixture"), import("../../src/server/window-usage.fixture"),
    import("../../src/config/onboarding"), import("../../src/server/api-router"), import("../../src/server/api-setup"),
  ]);
  const database = process.env.TOKENATLAS_DB!;
  const paths = await import("../../src/config/paths");
  if (paths.ARCHIVE_ROOT !== process.env.TOKENATLAS_ARCHIVE || paths.CONFIG_ROOT !== process.env.TOKENATLAS_CONFIG)
    throw new Error("Start the comparison in a fresh process; application paths were imported before isolation");
  onboarding.initializeOnboarding(database, false);
  const sqlite = new sqliteModule.Database(database, { create: true });
  try {
    migrations.applyDrizzleMigrations(orm.drizzle(sqlite));
    const subscriptions = [
      { id: "codex1", vendor: "codex", account: "alpha@example.test", label: "Alpha · dane testowe", status: "active" as const },
      { id: "codex2", vendor: "codex", account: "beta@example.test", label: "Beta · dane testowe", status: "active" as const },
    ];
    const sources = subscriptions.map((_, index) => ({ vendor: "codex", machine: "SYNTHETIC", login: `preview-${index + 1}`,
      home: path.join(process.env.TOKENATLAS_ARCHIVE!, "codex", index ? "b" : "a"),
      source_home: path.join(process.env.USERPROFILE!, `profile-${index + 1}`, ".codex") }));
    const accounts = { version: 2 as const, subscriptions, sources };
    fs.writeFileSync(path.join(process.env.TOKENATLAS_CONFIG!, "accounts.json"), JSON.stringify(accounts));
    const day = 86_400_000, now = Date.parse(FIXTURE_TIME);
    const cycleCount = options.metrics ? 10 : 3, pointCount = options.metrics ? 50 : 5;
    const model = options.metrics ? "gpt-6-sol" : "gpt-5";
    sqlite.exec(`CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, home TEXT NOT NULL, path TEXT NOT NULL, ts TEXT NOT NULL,
      surface TEXT, model TEXT, project_id TEXT, cwd TEXT, in_tok INTEGER NOT NULL DEFAULT 0,
      cached_in INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
      out_tok INTEGER NOT NULL DEFAULT 0, reasoning_out INTEGER NOT NULL DEFAULT 0,
      resp_ms INTEGER, effort TEXT);
      CREATE TABLE ratelimit (home TEXT NOT NULL, path TEXT, ts TEXT NOT NULL, window_minutes INTEGER NOT NULL,
      limit_id TEXT NOT NULL, used_percent REAL NOT NULL, resets_at INTEGER, plan_type TEXT, limit_name TEXT);
      CREATE INDEX ratelimit_range_sources ON ratelimit(ts,home);`);
    sqlite.transaction(() => {
      for (const [index, sub] of subscriptions.entries()) {
        const source = sources[index]!;
        for (let cycle = 0; cycle < cycleCount; cycle++) {
          const reset = now + 3 * day - (cycleCount - 1 - cycle) * 7 * day;
          for (let point = 0; point < pointCount; point++) {
            const offset = options.metrics ? point / (pointCount - 1) * 6 : point;
            const ts = new Date(reset - 7 * day + offset * day + (options.metrics ? 60_000 : -60_000)).toISOString();
            if (options.metrics && Date.parse(ts) >= now) continue;
            sqlite.query(`INSERT INTO events(home,path,ts,surface,model,project_id,in_tok,cached_in,out_tok,resp_ms,effort)
              VALUES (?,?,?,'cli',?,?,?,?,?,?,'high')`).run(source.home, `${source.home}/cycle-${cycle}.jsonl`, ts, model,
              ["Atlas demo", "Website demo", "Research demo"][point % 3]!, (index + 1) * 12000 + point * 1000, 8000, 2400,
              options.metrics ? (Date.parse(ts) >= now - 7 * day ? 24_000 : 30_000) : null);
            if (!options.metrics) sqlite.query(`INSERT INTO ratelimit VALUES (?,?,?,10080,'codex',?,?, 'pro','weekly')`)
              .run(source.home, `${source.home}/cycle-${cycle}.jsonl`, ts, 5 + (options.metrics ? point / (pointCount - 1) * 32 : point * 8) + index * 10, Math.floor(reset / 1000));
          }
          if (options.metrics) {
            const start = reset - 7 * day, stop = Math.min(reset, now) - 60_000;
            for (let at = start; at <= stop; at = Math.min(at + 15 * 60_000, stop)) {
              sqlite.query(`INSERT INTO ratelimit VALUES (?,?,?,10080,'codex',?,?, 'pro','weekly')`)
                .run(source.home, `${source.home}/cycle-${cycle}.jsonl`, new Date(at).toISOString(),
                  (at - start) / (stop - start) * (37 + index * 10), Math.floor(reset / 1000));
              if (at === stop) break;
            }
          }
        }
        for (const [kind, minutes, percent, reset] of [["primary", 300, 22 + index * 12, now + 2 * 3_600_000],
          ["secondary", 10080, 37 + index * 10, now + 3 * day]] as const) {
          sqlite.query(`INSERT INTO probe_windows(provider,subject,ts,kind,limit_group,scope,plan,
            reported_percent_side,used_percent,window_minutes,resets_at,machine,profile,extra)
            VALUES ('codex',?, ?,?,'codex','subscription','pro','used',?,?,?,?,?,?)`)
            .run(sub.id, new Date(now - 60_000).toISOString(), kind, percent, minutes, new Date(reset).toISOString(),
              source.machine, source.login, JSON.stringify({ home: source.source_home }));
        }
      }
      sqlite.exec("UPDATE sync_revisions SET data_revision=1 WHERE id=1");
    })();
    periods.replaceDeclaredPeriods(sqlite, periods.ACCOUNT_PERIODS, sources.map((_, index) => ({ provider: "codex",
      subject: `codex/${index ? "b" : "a"}`, value: subscriptions[index]!.id, from: "2000-01-01", until: null,
      origin: "declared" as const, firstSeen: null, lastSeen: null, readings: 0, evidence: "synthetic onboarding comparison" })));
    if (options.metrics) periods.replaceDeclaredPeriods(sqlite, periods.PLAN_PERIODS, subscriptions.map(sub => ({ provider: "codex",
      subject: sub.id, value: "pro", from: "2000-01-01", until: null,
      origin: "declared" as const, firstSeen: null, lastSeen: null, readings: 0, evidence: "synthetic dated plan" })));
    const ctx: AppContext = {
      sqlite, accounts, eraErrors: [], homeConflict: null, homeToSubId: new Map(), subIdToHomes: new Map(),
      eras: eras.buildEraIndex(subscriptions),
      rateCards: { version: 1, currency: "USD", unit: "per 1M", vendors: { openai: { models: {
        [model]: { in_uncached: 1.25, in_cache_read: 0.125, in_cache_write: 0, out_total: 10 },
      } } } },
      claudeGauge: {} as AppContext["claudeGauge"], grokGauge: {} as AppContext["grokGauge"],
      cycles: {} as AppContext["cycles"], plans: {} as AppContext["plans"], plansCatalog: { provider_groups: [] },
      rootDir: root, manualCapacity: [], probeSourceExists: () => false, scanCodexProfiles: () => [], scanVendorProfiles: () => [],
    };
    maps.rebuildSubscriptionMaps(ctx);
    ctx.rateCards = ledger.fixtureCodexRateCard(ctx.rateCards);
    if (options.metrics) {
      const accounting = ctx.rateCards.codex_accounting!;
      const credit = accounting.rules.find(rule => rule.model === model && rule.billing_basis !== "api_equivalent_usd" && rule.speed === "standard");
      if (!credit) throw new Error("Synthetic model needs an explicit credit rate fixture");
      ctx.rateCards = { ...ctx.rateCards, codex_accounting: { ...accounting, rules: [
        ...accounting.rules.filter(rule => rule.model !== model || rule.billing_basis === "api_equivalent_usd"),
        { ...credit, id: "synthetic-preview-credits", valid_from: "2000-01-01", valid_until: undefined },
      ] } };
    }
    const declared = sources.map((source, index) => ({ ...source, id: subscriptions[index]!.id }));
    usage.prepareUsageRegisters(sqlite, ctx.rateCards, declared, ctx.homeToSubId);
    probes.prepareProbeReaderFixture(sqlite, declared);
    limits.prepareLimitWindowsFixture(sqlite, { sources: declared, subscriptions });
    windows.prepareWindowUsageFixture(sqlite, { rateCards: ctx.rateCards, subscriptions, manualCapacity: () => [], cycles: { windows: [] } });
    for (let step = 0; step < 1000; step++) {
      if (!store.publishCurrentBatch(sqlite, registry.currentRegistry(subscriptions, FIXTURE_TIME), FIXTURE_TIME, 32, accounts)) break;
      if (step === 999) throw new Error("Synthetic current fixture did not settle");
    }
    const metricPackage = options.metrics
      ? await (await import("./metrics-preview-fixture")).prepareMetricPreview(ctx, database, root)
      : null;
    // The embedded read context reads the same prepared facts inline, with no worker or provider lifecycle.
    const readApi = router.createFetchHandler(ctx);
    const stateContext: AppContext = { ...ctx, dbPath: database, onboardingInFlight: () => false,
      confirmLocations: () => { sqlite.query("INSERT OR REPLACE INTO meta(key,value) VALUES ('setup:locations-confirmed','1')").run(); } };
    const stateApi = router.createFetchHandler(stateContext);
    const initialState = onboarding.readOnboarding(database);
    // Freeze setup before consent: re-running profile discovery could consult inherited provider overrides.
    const setupState = await setup.handleSetup(stateContext).json();
    const sourceFields = ["vendor", "machine", "login", "home", "source_home"] as const;
    const sourceSignature = (source: Record<string, unknown>) => JSON.stringify(sourceFields.map(key => source[key] ?? ""));
    const expectedSources = setupState.suggestion.map(sourceSignature).sort();
    return {
      database, fixtureTime: FIXTURE_TIME, counts: { accounts: 2, events: (sqlite.query("SELECT COUNT(*) n FROM events").get() as { n: number }).n, projects: 3 },
      readApi, stateApi, metricPackage, context: ctx,
      setup: () => Response.json(setupState), onboarding: () => onboarding.readOnboarding(database),
      async confirmSetup(req: Request) {
        // The fixture is already configured; only an identical wizard declaration can be acknowledged.
        const refused = () => Response.json({ error: "Only the unchanged predefined test sources can be confirmed in this comparison", synthetic: true }, { status: 405 });
        let body: Record<string, unknown>;
        try { body = await req.json() as Record<string, unknown>; } catch { return refused(); }
        if (!body || typeof body !== "object" || Array.isArray(body)
          || Object.keys(body).some(key => !["archive", "config", "snapshot", "sources", "subscriptions"].includes(key))
          || [body.archive, body.config, body.snapshot].some(value => value != null && value !== "")
          || body.subscriptions !== undefined && (!Array.isArray(body.subscriptions) || body.subscriptions.length > 0)
          || !Array.isArray(body.sources) || body.sources.some(source => !source || typeof source !== "object" || Array.isArray(source)
            || Object.keys(source).some(key => !sourceFields.includes(key as typeof sourceFields[number]))
            || Object.values(source).some(value => typeof value !== "string"))) return refused();
        const actual = body.sources.map(source => sourceSignature(source as Record<string, unknown>)).sort();
        if (JSON.stringify(actual) !== JSON.stringify(expectedSources)) return refused();
        return Response.json({ ok: true, wrote: [], restart_required: false, restart_reason: null, state: setupState, synthetic: true });
      },
      replay: () => onboarding.saveOnboarding(database, initialState),
      async close() {
        await Promise.all([ctx.analysisReader?.close(), ctx.directReader?.close(),
          stateContext.analysisReader?.close(), stateContext.directReader?.close()]);
        sqlite.close(true);
      },
    };
  } catch (error) { sqlite.close(true); throw error; }
}
