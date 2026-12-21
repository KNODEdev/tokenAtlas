import fs from "node:fs";
import path from "node:path";
import {
  storeMetricReport,
  exportMetricPackage,
  verifyMetricReport,
  listMetricReports,
  recordMetricPublication,
} from "../../src/server/metric-report-store";
import {
  metricPeriods,
  METRIC_REPORT_METHOD,
} from "../../src/shared/metric-report";
import type { MetricReportEvidence } from "../../src/shared/metric-report-method";
export function syntheticMetricEvidence(
  asOf = "2026-10-31T00:00:00.000Z",
): MetricReportEvidence {
  const periods = metricPeriods(asOf);
  const windows = [periods.capacity, periods.previousCapacity].flatMap((p) =>
    [1, 9, 17].map((days, i) => ({
      id: `${p.from}-${i}`,
      start: new Date(Date.parse(p.from) + days * 86400000).toISOString(),
      end: new Date(Date.parse(p.from) + (days + 7) * 86400000).toISOString(),
      plan: "synthetic-plan",
      price: 100,
      priceVersion: "synthetic-plan-v1",
      priceFrom: "2000-01-01",
      priceSource: "synthetic catalog",
      apiUsd: 100,
      observedPp: 25,
      lowerBound: false,
      reasons: [],
      context: "synthetic-weekly-cohort-v1",
    })),
  );
  const point = (scale: number) => ({
    calls: 40,
    timedCalls: 40,
    longCalls: 40,
    longOut: 40000,
    longMs: 400000 / scale,
    firstToken: {
      turns: 40,
      histogram: [
        [0, 1],
        [1000 / scale, 35],
        [5000 / scale, 4],
      ] as Array<[number, number]>,
    },
    context: "synthetic-weekly-cohort-v1",
  });
  return {
    version: 1,
    methodVersion: METRIC_REPORT_METHOD,
    asOf,
    cohort: {
      provider: "codex",
      model: "synthetic-model",
      mode: "standard",
      effort: "high",
      plan: "synthetic-plan",
      funding: "subscription",
      timing: "synthetic client turn",
    },
    capacity: windows,
    speed: { current: point(2), previous: point(1) },
    preparation: { capacity: false, speed: false, ttft: false },
    sourceWatermarks: { capacity: null, speed: null, ttft: null },
    rateCardVersion: "synthetic-rate-v1",
  };
}
const command = process.argv[2],
  arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i < 0 ? undefined : process.argv[i + 1];
  };
if (import.meta.main) {
  if (command === "capture") {
    const database = arg("--database"),
      account = arg("--account"),
      provider = arg("--provider"),
      asOf = arg("--as-of");
    if (!database || !account || !provider || !asOf)
      throw new Error(
        "capture --database FILE --account ID --provider ID --as-of UTC_DAY_BOUNDARY [--reason late_observations]",
      );
    const { historyAccessAllowed } = await import(
      "../../src/config/onboarding"
    );
    if (!historyAccessAllowed(database))
      throw new Error("History access unavailable or background work paused");
    const { Database } = await import("../../src/db/sqlite");
    const { readonlyContext } = await import("./export-howto-snapshot");
    const { captureMetricReport } = await import(
      "../../src/server/metric-report-producer"
    );
    const db = new Database(database, { readonly: true });
    try {
      const ctx = readonlyContext(db, database);
      const report = await captureMetricReport(ctx, {
        account,
        provider,
        asOf,
        reason: arg("--reason"),
        reconstruction: true,
      });
      console.log(
        JSON.stringify({
          reportId: report.reportId,
          revision: report.revision,
          contentHash: report.contentHash,
          publication: false,
        }),
      );
    } finally {
      db.close();
    }
  } else if (command === "receipt") {
    const database = arg("--database"),
      reportId = arg("--report"),
      publishedAt = arg("--published-at"),
      siteCommit = arg("--site-commit"),
      buildHash = arg("--build-hash");
    if (!database || !reportId || !publishedAt || !siteCommit || !buildHash)
      throw new Error(
        "receipt --database FILE --report ID --published-at ISO --site-commit COMMIT --build-hash SHA256 (confirmed deployment only)",
      );
    verifyMetricReport(database, reportId);
    recordMetricPublication(database, {
      reportId,
      publishedAt,
      siteCommit,
      buildHash,
    });
    console.log(JSON.stringify({ reportId, receiptRecorded: true }));
  } else if (command === "fixture") {
    const out = arg("--out");
    if (!out)
      throw new Error("fixture --out DIR required (synthetic local state)");
    const database = path.resolve(out, "fixture", "results.sqlite"),
      scope = { account: "synthetic-author", provider: "codex" };
    const first = storeMetricReport(database, {
      scope,
      evidence: syntheticMetricEvidence("2026-10-30T00:00:00.000Z"),
      reconstruction: true,
      appCommit: "synthetic",
    });
    const current = syntheticMetricEvidence();
    storeMetricReport(database, {
      scope,
      evidence: current,
      reconstruction: false,
      appCommit: "synthetic",
    });
    const corrected = syntheticMetricEvidence("2026-10-30T00:00:00.000Z");
    corrected.speed.current.longOut = 44000;
    storeMetricReport(database, {
      scope,
      evidence: corrected,
      reconstruction: true,
      reason: "late_observations",
      appCommit: "synthetic",
    });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(
      path.join(out, "metrics.json"),
      JSON.stringify(exportMetricPackage(database, scope), null, 2) + "\n",
    );
    console.log(
      JSON.stringify({
        synthetic: true,
        package: path.join(out, "metrics.json"),
        original: first.reportId,
        reports: listMetricReports(database, scope).reports.length,
      }),
    );
  } else if (command === "export") {
    const database = arg("--database"),
      account = arg("--account"),
      provider = arg("--provider"),
      out = arg("--out");
    if (!database || !account || !provider || !out)
      throw new Error(
        "export --database FILE --account ID --provider ID --out FILE required",
      );
    const data = exportMetricPackage(database, { account, provider });
    const target = path.resolve(out),
      staged = `${target}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(staged, JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(staged, target);
    console.log(
      JSON.stringify({
        reports: data.reports.length,
        latest: data.latest,
        out: target,
      }),
    );
  } else if (command === "verify") {
    const database = arg("--database"),
      id = arg("--report");
    if (!database || !id)
      throw new Error("verify --database FILE --report ID required");
    console.log(JSON.stringify(verifyMetricReport(database, id)));
  } else
    throw new Error(
      "Expected capture, fixture, export, verify or receipt; nothing is published to the Internet",
    );
}
