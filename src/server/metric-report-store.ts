import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { databaseLocalStateRoot } from "../db/location";
import {
  buildMetricHistory,
  type MetricHistoryContexts,
} from "../shared/metric-report-history";
import {
  evaluateMetricEvidence,
  evaluateMetricEvidenceWithContexts,
  type MetricReportEvidence,
} from "../shared/metric-report-method";
import {
  METRIC_REPORT_METHOD,
  metricPeriods,
  type MetricReport,
  type MetricPublication,
  type PublicMetricPackage,
} from "../shared/metric-report";
export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
export const metricHash = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
export const metricReportRoot = (database: string) =>
  path.join(databaseLocalStateRoot(database), "metric-reports");
interface Index {
  version: 1;
  datasets: Record<string, string>;
  entries: Array<{
    reportId: string;
    datasetId: string;
    asOf: string;
    revision: number;
    evidenceHash: string;
    methodVersion: string;
    // Fingerprints prepared from this entry's frozen evidence. Older entries lack them.
    historyContexts?: MetricHistoryContexts;
  }>;
  publications: MetricPublication[];
}
const empty = (): Index => ({
  version: 1,
  datasets: {},
  entries: [],
  publications: [],
});
function index(database: string): Index {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(metricReportRoot(database), "index.json"),
        "utf8",
      ),
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty();
    throw e;
  }
}
function atomic(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const staged = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(staged, "wx", 0o600);
    try {
      fs.writeFileSync(fd, canonicalJson(value) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(staged, file);
  } finally {
    fs.rmSync(staged, { force: true });
  }
}
function immutable(file: string, value: unknown) {
  // All store writers hold writer.lock; the final rename exposes only a complete file.
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, "utf8") !== canonicalJson(value) + "\n")
      throw new Error("Immutable evidence conflict");
    return;
  }
  atomic(file, value);
}
function acquireMetricLock(database: string, name: string): () => void {
  const lock = path.join(metricReportRoot(database), name);
  fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
  if (fs.existsSync(lock)) {
    let alive = true;
    try {
      const pid = Number(fs.readFileSync(lock, "utf8"));
      if (pid > 0) {
        try {
          process.kill(pid, 0);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ESRCH") alive = false;
        }
      } else alive = Date.now() - fs.statSync(lock).mtimeMs < 60000;
    } catch {}
    if (!alive) fs.rmSync(lock, { force: true });
  }
  let fd: number;
  try {
    fd = fs.openSync(lock, "wx", 0o600);
  } catch {
    throw new Error(
      "Metric report store busy; retry after its writer completes",
    );
  }
  try {
    fs.writeFileSync(fd, String(process.pid));
    fs.fsyncSync(fd);
  } catch (error) {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
    throw error;
  }
  return () => {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
  };
}
function locked<T>(database: string, run: () => T): T {
  const release = acquireMetricLock(database, "writer.lock");
  try {
    return run();
  } finally {
    release();
  }
}
export async function withMetricCaptureLock<T>(
  database: string,
  run: () => Promise<T>,
): Promise<T> {
  const release = acquireMetricLock(database, "capture.lock");
  try {
    return await run();
  } finally {
    release();
  }
}
export function readMetricReport(
  database: string,
  id: string,
): MetricReport | null {
  if (!/^report-[a-f0-9]{32}$/.test(id)) return null;
  const file = path.join(metricReportRoot(database), "reports", `${id}.json`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
export function listMetricReports(
  database: string,
  scope?: { account?: string; provider?: string },
) {
  const idx = index(database),
    keys = Object.entries(idx.datasets)
      .filter(([key]) => {
        const s = JSON.parse(key);
        return (
          (!scope?.account ||
            scope.account === "__all__" ||
            scope.account === "all" ||
            s.account === scope.account) &&
          (!scope?.provider ||
            scope.provider === "all" ||
            s.provider === scope.provider)
        );
      })
      .map(([, id]) => id);
  const contexts = new Map<string, MetricHistoryContexts>();
  const reports = idx.entries
    .filter((e) => keys.includes(e.datasetId))
    .sort((a, b) => b.asOf.localeCompare(a.asOf) || b.revision - a.revision)
    .flatMap((entry) => {
      const report = readMetricReport(database, entry.reportId);
      if (!report) return [];
      if (entry.historyContexts && entry.evidenceHash === report.evidenceHash)
        contexts.set(report.reportId, entry.historyContexts);
      return [report];
    });
  return {
    reports,
    latest: reports[0]?.reportId ?? null,
    history: buildMetricHistory(reports, contexts),
    publications: idx.publications.filter((p) =>
      reports.some((r) => r.reportId === p.reportId),
    ),
  };
}
function storeMetricReportUnlocked(
  database: string,
  input: {
    scope: { account: string; provider: string };
    evidence: MetricReportEvidence;
    appCommit?: string;
    reconstruction?: boolean;
    reason?: string;
    now?: string;
  },
): MetricReport {
  const idx = index(database),
    key = canonicalJson(input.scope),
    mappingFile = path.join(metricReportRoot(database), "datasets.json");
  let mappings: Record<string, string> = {};
  try {
    mappings = JSON.parse(fs.readFileSync(mappingFile, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const datasetId = mappings[key] ?? idx.datasets[key] ?? randomUUID(),
    evidenceHash = metricHash(input.evidence);
  if (!mappings[key]) {
    mappings[key] = datasetId;
    atomic(mappingFile, mappings);
  }
  const previous = idx.entries
    .filter((e) => e.datasetId === datasetId && e.asOf === input.evidence.asOf)
    .sort((a, b) => b.revision - a.revision)[0];
  if (
    previous?.evidenceHash === evidenceHash &&
    previous.methodVersion === METRIC_REPORT_METHOD
  )
    return readMetricReport(database, previous.reportId)!;
  const { metrics, contexts } = evaluateMetricEvidenceWithContexts(
    input.evidence,
  );
  const historyContexts: MetricHistoryContexts = {};
  for (const name of ["capacity", "throughput", "ttft"] as const) {
    const context = contexts[name];
    if (context && !/^(?:unknown|mixed|mixed_or_unknown)(?:$|:)/.test(context))
      historyContexts[name] = metricHash(["history-context-v1", context]);
  }
  // Incomplete preparation never displaces a completed edition.
  if (metrics.some((m) => m.preparation === "preparing"))
    throw new Error("Metric dependencies preparing");
  const old = previous ? readMetricReport(database, previous.reportId) : null;
  const report: MetricReport = {
    schemaVersion: 1,
    methodVersion: METRIC_REPORT_METHOD,
    datasetId,
    reportId: `report-${metricHash([datasetId, input.evidence.asOf, METRIC_REPORT_METHOD, evidenceHash, (previous?.revision ?? 0) + 1, previous?.reportId ?? null]).slice(0, 32)}`,
    revision: (previous?.revision ?? 0) + 1,
    supersedes: previous?.reportId ?? null,
    correctionReason: previous ? (input.reason ?? "source_correction") : null,
    changedMetrics: metrics
      .filter((m, i) => !old || metricHash(m) !== metricHash(old.metrics[i]))
      .map((m) => m.metric),
    reportAsOf: input.evidence.asOf,
    generatedAt: input.now ?? new Date().toISOString(),
    reconstruction: input.reconstruction ?? true,
    periods: metricPeriods(input.evidence.asOf),
    sourceRevision: evidenceHash,
    sourceWatermarks: input.evidence.sourceWatermarks,
    metrics,
    appCommit: input.appCommit ?? "unknown",
    evidenceHash,
    contentHash: "",
  };
  const { contentHash: _, ...content } = report;
  report.contentHash = metricHash(content);
  const root = metricReportRoot(database);
  const { capacity, speed, ...metadata } = input.evidence;
  const chunk = (value: unknown) => {
    const hash = metricHash(value);
    immutable(path.join(root, "chunks", `${hash}.json`), value);
    return hash;
  };
  immutable(path.join(root, "evidence", `${evidenceHash}.json`), {
    metadata,
    capacityRefs: capacity.map(chunk),
    speedRefs: {
      current: chunk(speed.current),
      previous: chunk(speed.previous),
    },
  });
  const orphan = readMetricReport(database, report.reportId);
  if (orphan) {
    if (
      orphan.evidenceHash !== evidenceHash ||
      orphan.revision !== report.revision
    )
      throw new Error("Conflicting orphan report");
    Object.assign(report, orphan);
  }
  immutable(path.join(root, "reports", `${report.reportId}.json`), report);
  idx.datasets[key] = datasetId;
  idx.entries.push({
    reportId: report.reportId,
    datasetId,
    asOf: report.reportAsOf,
    revision: report.revision,
    evidenceHash,
    methodVersion: report.methodVersion,
    historyContexts,
  });
  atomic(path.join(root, "index.json"), idx);
  bumpMetricPublication(database);
  return report;
}
export function verifyMetricReport(database: string, id: string) {
  const report = readMetricReport(database, id);
  if (!report) throw new Error("Unknown report");
  const root = metricReportRoot(database),
    manifest = JSON.parse(
      fs.readFileSync(
        path.join(root, "evidence", `${report.evidenceHash}.json`),
        "utf8",
      ),
    );
  const chunk = (hash: string) => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid evidence chunk");
    const value = JSON.parse(
      fs.readFileSync(path.join(root, "chunks", `${hash}.json`), "utf8"),
    );
    if (metricHash(value) !== hash)
      throw new Error("Evidence chunk hash mismatch");
    return value;
  };
  const evidence: MetricReportEvidence = {
    ...manifest.metadata,
    capacity: manifest.capacityRefs.map(chunk),
    speed: {
      current: chunk(manifest.speedRefs.current),
      previous: chunk(manifest.speedRefs.previous),
    },
  };
  const { contentHash, ...content } = report;
  if (
    metricHash(content) !== contentHash ||
    metricHash(evidence) !== report.evidenceHash ||
    canonicalJson(evaluateMetricEvidence(evidence)) !==
      canonicalJson(report.metrics)
  )
    throw new Error("Frozen evidence verification failed");
  return { reportId: id, valid: true as const };
}
/** An explicit field projection; private evidence and account mappings never cross this boundary. */
export function publicMetricReport(r: MetricReport): MetricReport {
  return {
    schemaVersion: r.schemaVersion,
    methodVersion: r.methodVersion,
    datasetId: r.datasetId,
    reportId: r.reportId,
    revision: r.revision,
    supersedes: r.supersedes,
    correctionReason: r.correctionReason,
    changedMetrics: r.changedMetrics.map((m) => m),
    reportAsOf: r.reportAsOf,
    generatedAt: r.generatedAt,
    reconstruction: r.reconstruction,
    periods: {
      capacity: {
        from: r.periods.capacity.from,
        until: r.periods.capacity.until,
      },
      previousCapacity: {
        from: r.periods.previousCapacity.from,
        until: r.periods.previousCapacity.until,
      },
      speed: { from: r.periods.speed.from, until: r.periods.speed.until },
      previousSpeed: {
        from: r.periods.previousSpeed.from,
        until: r.periods.previousSpeed.until,
      },
    },
    sourceRevision: r.sourceRevision,
    sourceWatermarks: {
      capacity: r.sourceWatermarks.capacity,
      speed: r.sourceWatermarks.speed,
      ttft: r.sourceWatermarks.ttft,
    },
    metrics: r.metrics.map((m) => ({
      metric: m.metric,
      unit: m.unit,
      cohort: {
        provider: m.cohort.provider,
        model: m.cohort.model,
        mode: m.cohort.mode,
        effort: m.cohort.effort,
        plan: m.cohort.plan,
        funding: m.cohort.funding,
        timing: m.cohort.timing,
      },
      basis: m.basis,
      value: m.value,
      previous: m.previous,
      change: m.change,
      p90: m.p90,
      counts: {
        current: m.counts.current,
        previous: m.counts.previous,
        accounts: m.counts.accounts,
      },
      coverage: { current: m.coverage.current, previous: m.coverage.previous },
      quality: m.quality,
      preparation: m.preparation,
      comparable: m.comparable,
      reasons: m.reasons.map((r) => r),
      priceBasis: m.priceBasis,
      rateCardVersion: m.rateCardVersion,
      ...(m.price !== undefined
        ? {
            price: m.price
              ? {
                  monthlyUsd: m.price.monthlyUsd,
                  currency: m.price.currency,
                  effectiveFrom: m.price.effectiveFrom,
                  source: m.price.source,
                  kind: m.price.kind,
                }
              : null,
          }
        : {}),
      ...(m.exclusions !== undefined
        ? {
            exclusions: Object.fromEntries(
              Object.entries(m.exclusions).map(([reason, count]) => [
                reason,
                count,
              ]),
            ),
          }
        : {}),
      ...(m.modelMix !== undefined
        ? {
            modelMix: m.modelMix.map((m) => ({
              model: m.model,
              share: m.share,
            })),
          }
        : {}),
    })),
    appCommit: r.appCommit,
    evidenceHash: r.evidenceHash,
    contentHash: r.contentHash,
  };
}
export function exportMetricPackage(
  database: string,
  scope: { account: string; provider: string },
): PublicMetricPackage {
  const list = listMetricReports(database, scope);
  for (const report of list.reports)
    verifyMetricReport(database, report.reportId);
  return {
    schemaVersion: 1,
    datasetLabel: "author measurements",
    reports: list.reports.map(publicMetricReport),
    latest: list.latest,
    history: list.history,
    publications: list.publications.map((p) => ({
      reportId: p.reportId,
      publishedAt: p.publishedAt,
      siteCommit: p.siteCommit,
      buildHash: p.buildHash,
    })),
  };
}
function recordMetricPublicationUnlocked(
  database: string,
  receipt: MetricPublication,
) {
  if (
    !readMetricReport(database, receipt.reportId) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
      receipt.publishedAt,
    ) ||
    !Number.isFinite(Date.parse(receipt.publishedAt)) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(receipt.siteCommit) ||
    !/^[a-f0-9]{64}$/.test(receipt.buildHash) ||
    Object.keys(receipt).some(
      (key) =>
        !["reportId", "publishedAt", "siteCommit", "buildHash"].includes(key),
    )
  )
    throw new Error("Invalid publication receipt");
  const normalized = new Date(receipt.publishedAt).toISOString();
  if (normalized !== receipt.publishedAt.replace(/(?<!\.\d{3})Z$/, ".000Z"))
    throw new Error("Invalid publication receipt timestamp");
  receipt = {
    reportId: receipt.reportId,
    publishedAt: normalized,
    siteCommit: receipt.siteCommit,
    buildHash: receipt.buildHash,
  };
  const idx = index(database);
  if (idx.publications.some((p) => canonicalJson(p) === canonicalJson(receipt)))
    return;
  idx.publications.push({ ...receipt });
  atomic(path.join(metricReportRoot(database), "index.json"), idx);
  bumpMetricPublication(database);
}

export function storeMetricReport(
  database: string,
  input: Parameters<typeof storeMetricReportUnlocked>[1],
): MetricReport {
  return locked(database, () => storeMetricReportUnlocked(database, input));
}
export function recordMetricPublication(
  database: string,
  receipt: MetricPublication,
): void {
  return locked(database, () =>
    recordMetricPublicationUnlocked(database, receipt),
  );
}

export function latestMetricReportEntry(
  database: string,
  scope: { account: string; provider: string },
) {
  const idx = index(database),
    id = idx.datasets[canonicalJson(scope)];
  return idx.entries
    .filter((e) => e.datasetId === id)
    .sort((a, b) => b.asOf.localeCompare(a.asOf) || b.revision - a.revision)[0];
}

export function metricPeriodEntries(
  database: string,
  scope: { account: string; provider?: string },
) {
  const idx = index(database),
    datasets = Object.entries(idx.datasets)
      .filter(([key]) => {
        const parsed = JSON.parse(key);
        return (
          parsed.account === scope.account &&
          (!scope.provider || parsed.provider === scope.provider)
        );
      })
      .map(([, id]) => id);
  return idx.entries
    .filter((e) => datasets.includes(e.datasetId))
    .sort((a, b) => b.asOf.localeCompare(a.asOf) || b.revision - a.revision);
}

function bumpMetricPublication(database: string): void {
  const file = path.join(metricReportRoot(database), "publication.json");
  let revision = 0;
  try {
    revision = JSON.parse(fs.readFileSync(file, "utf8")).revision;
  } catch {}
  atomic(file, { revision: revision + 1 });
}
export function metricReportPublicationStamp(database?: string): string {
  if (!database) return "unavailable";
  try {
    return fs.readFileSync(
      path.join(metricReportRoot(database), "publication.json"),
      "utf8",
    );
  } catch {
    return "missing";
  }
}
export function markMetricReportFreshness(
  database: string,
  reportId: string,
  stamp: string,
): void {
  if (!/^report-[a-f0-9]{32}$/.test(reportId))
    throw new Error("Invalid report ID");
  locked(database, () => {
    atomic(
      path.join(metricReportRoot(database), "freshness", `${reportId}.json`),
      { stamp },
    );
    bumpMetricPublication(database);
  });
}
