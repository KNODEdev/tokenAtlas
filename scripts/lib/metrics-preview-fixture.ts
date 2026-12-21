import fs from "node:fs";
import path from "node:path";
import type { AppContext } from "../../src/server/app-context-types";

/** Prepared synthetic usage, timing and meter projections drive the ordinary report producer. */
export async function prepareMetricPreview(context: AppContext, database: string, root: string) {
  const ctx = { ...context, dbPath: database };
  const [{ installModelSpeedTracking, advanceModelSpeeds }, { advanceCapacityCycleResults },
    { firstTokenAdapters }, { captureMetricReport }, { exportMetricPackage, verifyMetricReport }] = await Promise.all([
    import("../../src/db/model-speed-register"), import("../../src/server/capacity-cycle-producer"),
    import("../../src/providers/first-token"), import("../../src/server/metric-report-producer"), import("../../src/server/metric-report-store"),
  ]);
  const subscriptions = ctx.accounts.subscriptions ?? [];
  ctx.plansCatalog = { provider_groups: [{ id: "openai", label: "Synthetic OpenAI", aliases: ["openai", "codex"],
    plans: [{ plan_id: "pro", label: "Pro · test", aliases: ["pro"], versions: [{ from: "2000-01-01", usd_per_month: 100, source: "synthetic fixture" }] }] }] };
  ctx.plans = { capacity_regimes: subscriptions.map(sub => ({ id: `synthetic-${sub.id}`, subscription: sub.id,
    factor: 1, from: "2000-01-01", until: "2030-01-01", source: "user" as const, confirmed: true, note: "Synthetic ordinary entitlement" })) };
  context.plansCatalog = ctx.plansCatalog;
  context.plans = ctx.plans;
  installModelSpeedTracking(ctx.sqlite);
  for (let step = 0; step < 200; step++) {
    advanceModelSpeeds(ctx.sqlite, { limit: 2048, budgetMs: 1000 });
    if (!ctx.sqlite.query("SELECT 1 FROM model_speed_queue LIMIT 1").get()) break;
    if (step === 199) throw new Error("Synthetic timing projection did not settle");
  }
  const adapter = firstTokenAdapters.find(item => item.id === "codex")!;
  ctx.sqlite.query("INSERT OR REPLACE INTO response_time_state(provider,version,revision) VALUES ('codex',?,1)").run(adapter.version);
  ctx.sqlite.query(`INSERT INTO response_time_hours(provider,source,model,billing,hour,ms,turns,service_tier,effort,mode_known)
    SELECT provider,source,model,COALESCE(billing,''),hour,
      CASE WHEN hour >= ? THEN 800 ELSE 1200 END,calls,COALESCE(service_tier,''),COALESCE(effort,''),1
    FROM model_speed_hours WHERE provider='codex'`).run(Date.parse("2026-10-24T00:00:00Z") / 3_600_000);
  for (let step = 0; step < 200; step++) {
    const result = advanceCapacityCycleResults(ctx, { limit: 128, budgetMs: 1000 });
    if (!result?.pending) break;
    if (step === 199) throw new Error("Synthetic capacity projection did not settle");
  }
  const base = { provider: "codex", appCommit: "synthetic-preview", reconstruction: true };
  const lastDay = Date.parse("2026-10-31T00:00:00.000Z");
  const reportDays = Array.from({ length: 45 }, (_, day) => new Date(lastDay - (44 - day) * 86_400_000).toISOString())
    .filter(day => day !== "2026-10-18T00:00:00.000Z");
  for (const sub of subscriptions) {
    for (const asOf of reportDays) await captureMetricReport(ctx, { ...base, account: sub.id, asOf });
  }
  // Emulate a corrected prepared timing observation, without changing any installed source.
  ctx.sqlite.query("UPDATE model_speed_hours SET timed_long_ms=timed_long_ms+1000,timed_ms=timed_ms+1000 WHERE provider='codex' AND hour=?")
    .run((ctx.sqlite.query("SELECT MIN(hour) hour FROM model_speed_hours WHERE hour>=? AND hour<?").get(
      Date.parse("2026-10-23T00:00:00Z") / 3_600_000, Date.parse("2026-10-30T00:00:00Z") / 3_600_000) as { hour: number }).hour);
  for (const sub of subscriptions) {
    await captureMetricReport(ctx, { ...base, account: sub.id, asOf: "2026-10-30T00:00:00.000Z", reason: "source_correction" });
  }
  const packageFile = path.join(root, "public-metrics.json");
  const result = exportMetricPackage(database, { account: "codex1", provider: "codex" });
  for (const report of result.reports) verifyMetricReport(database, report.reportId);
  fs.writeFileSync(packageFile, JSON.stringify(result, null, 2) + "\n");
  return packageFile;
}
