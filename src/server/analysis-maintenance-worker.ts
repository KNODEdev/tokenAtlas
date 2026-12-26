import { advanceMetricReports } from "./metric-report-producer";
import path from "node:path";
import { cloudProfiles } from "../sync/claude-cloud-sync";
import { toArchivePhysicalPath } from "../config/paths";
import { fxRatesInFlight, settleFxRates } from "./fx-rates";
import { accessAllowed } from "../config/onboarding";
import { parentPort, workerData } from "node:worker_threads";
import { Database } from "../db/sqlite";
import { rateCardsFileReader } from "./rate-cards-file";
import type { CurrentConfig } from "./current/registry";
import type { RateCard } from "./pricing";
import type { AnalysisMaintenanceResult } from "./analysis-maintenance";
import { BacklogProgress, ProgressRegistry, progressDirectory } from "../sync/progress";
import { runBackgroundTurn, type BackgroundTurn } from "./background-jobs";
import type { JournalDeliveryTarget } from "../providers/core/journal";
import { WriteLease } from "../db/write-lease";
import { fixCodexLedgerRules } from "../db/codex-ledger-adapters";
import type { WindowAnswer } from "../db/window-answers";
import { NativeFirstTokenReader } from "./first-token-producer";
import { IdleTurnGate } from "./idle-turn-gate";
import { heapCollector } from "./worker-heap";

/**
 * The background writer thread (U2.1): one connection, one turn per message, the jobs of
 * background-jobs.ts in order. A backlog uses up to two seconds of a turn (`turnMs`); ordinary
 * turns end after one pass.
 *
 * Each turn writes under the write lease (U2.2): taken at the start, checked between batches
 * (a sync run or remap that asks for it gets it at the next batch boundary) and given back at
 * the end of the turn. A turn that cannot take it runs only the read-only jobs.
 *
 * Once a turn leaves nothing to do, the next ones are skipped before the lease is taken until something
 * they read changes (idle-turn-gate.ts): an idle server neither computes nor writes.
 */
const options = workerData as { dbPath: string; turnMs?: number };
const turnMs = options.turnMs ?? 2000;

/**
 * The rate cards, read again only when the file changed: the jobs key what they derive from them (ledger
 * policy, reference valuations) by this object, so an unchanged file must give the same one every turn.
 */
const rateCardsFile = rateCardsFileReader();
const readRateCards = (): RateCard | null => {
  const { rates } = rateCardsFile();
  if (rates) fixCodexLedgerRules(rates);
  return rates;
};

const db = new Database(options.dbPath, { readwrite: true, create: false });
const progress = new ProgressRegistry(progressDirectory(options.dbPath));
const backlog = new BacklogProgress(progress);
db.exec("PRAGMA synchronous=NORMAL; PRAGMA cache_size=-65536; PRAGMA mmap_size=268435456; PRAGMA temp_store=MEMORY");
const lease = new WriteLease(db, "background");
const gate = new IdleTurnGate(db);
/** An archive verification cycle is under way: it continues while the database is idle. */
let verifyingFiles = false;
const firstTokenReader = new NativeFirstTokenReader(() => parentPort!.postMessage({ type: "first-token-ready", inFlight: firstTokenReader.running }));
interface TurnMessage { config: CurrentConfig; firstTokenOnly?: boolean; journal?: JournalDeliveryTarget | null; answers?: WindowAnswer[] }
const collectHeap = heapCollector();
parentPort!.on("message", async (message: TurnMessage | { close: true }) => {
  if ("close" in message) { void firstTokenReader.close().finally(() => { db.close(); parentPort!.close(); }); return; }
  await runTurn(message);
  // After a sync the turns of a backlog follow each other without a pause, and their garbage piled up to gigabytes.
  collectHeap();
});
/** Runs one turn and posts its result; the write lease is given back before it returns. */
async function runTurn(message: TurnMessage): Promise<void> {
  try {
    if (!accessAllowed(options.dbPath)) {
      parentPort!.postMessage({ catchUpNeeded: false, errors: {} } satisfies AnalysisMaintenanceResult); return;
    }
    const cloudRoots = accessAllowed(options.dbPath, "cloudHistory") ? cloudProfiles(options.dbPath).map(profile => path.resolve(profile.archiveDir)) : [];
    const canReadSource = (file: string) => accessAllowed(options.dbPath, "localHistory") || accessAllowed(options.dbPath, "cloudHistory") && cloudRoots.some(root => {
      const relative = path.relative(root, toArchivePhysicalPath(file));
      return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    });
    const rates = readRateCards();
    const verifyLocalArchive = accessAllowed(options.dbPath, "localHistory");
    const inputs = JSON.stringify([message.config, message.journal ?? null, cloudRoots, verifyLocalArchive, accessAllowed(options.dbPath, "prices")]);
    const idle = !message.firstTokenOnly && !message.answers?.length && gate.idle(inputs, rates);
    const writing = !idle && lease.tryAcquire();
    // A job that was told to stop leaves work a later turn must find.
    let yielded = false;
    const turn: BackgroundTurn = { db, config: message.config, rates, journal: message.journal ?? null, answers: message.answers ?? [],
      firstTokenReader, firstTokenOnly: message.firstTokenOnly, turnMs,
      canWrite: () => {
        const allowed = writing && lease.mayContinue() && accessAllowed(options.dbPath);
        if (!allowed) yielded = true;
        return allowed;
      },
      canReadSource, verifyLocalArchive,
      canRun: () => accessAllowed(options.dbPath), networkPrices: () => accessAllowed(options.dbPath, "prices"), holdsWriter: () => writing && lease.held, progress, backlog };
    let result: AnalysisMaintenanceResult;
    if (idle) {
      // Without the writer only the archive verification runs (files, no database rows).
      result = { ...(verifyingFiles ? runBackgroundTurn(turn) : { catchUpNeeded: false, errors: {} }), idle: true };
    } else {
      gate.reset();
      const dataVersion = gate.dataVersion(), changes = gate.changes();
      let unchanged = false;
      try {
        result = runBackgroundTurn(turn);
        unchanged = gate.changes() === changes;
      } finally { if (lease.held) lease.release(); }
      // Rows written by one job may be another's input, so a turn settles only when it wrote nothing. A failed
      // job's rolled-back rows count as written, so a turn with a failure settles anyway, for a shorter time.
      const failed = Object.keys(result.errors).length > 0;
      if (!message.firstTokenOnly && writing && !yielded && (unchanged || failed) && !result.catchUpNeeded && !fxRatesInFlight() && !firstTokenReader.running)
        gate.settle(inputs, rates, dataVersion, failed);
    }
    if (!message.firstTokenOnly) verifyingFiles = result.filesPending ?? false;
    if (!message.firstTokenOnly && (writing || idle) && accessAllowed(options.dbPath)) {
      try { await advanceMetricReports(options.dbPath, db, message.config, rates); } catch (error) { result.errors["metric-reports"] = error instanceof Error ? error.message : String(error); }
    }
    result.networkInFlight = fxRatesInFlight(); result.nativeInFlight = firstTokenReader.running;
    if (result.networkInFlight) void settleFxRates().then(() => parentPort!.postMessage({ type: "network-idle" }));
    parentPort!.postMessage(result satisfies AnalysisMaintenanceResult);
  } catch (error) {
    parentPort!.postMessage({ catchUpNeeded: false, errors: { turn: error instanceof Error ? error.message : String(error) } } satisfies AnalysisMaintenanceResult);
  }
}
