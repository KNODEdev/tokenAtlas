import type { Database } from "../db/sqlite";

/**
 * How long an unchanged database may go without a full turn. Work that follows the clock or a file
 * (a window that ended, a new UTC day, an edited declaration) waits at most this long; the declaration and
 * catalog files are read again once a minute anyway.
 */
export const IDLE_HEARTBEAT_MS = 60_000;
/** A turn whose job failed is retried sooner, but not every second: a lasting failure must not hold a core. */
export const FAILED_JOB_RETRY_MS = 5_000;

interface Settled { inputs: string; rates: object | null; dataVersion: number; changes: number; until: number }

/**
 * Decides whether a background turn could find any work. A full turn over a large history costs about a
 * second of CPU even when every queue is empty, and the server asks for one every second. Every producer
 * works from committed rows, so after a turn that left nothing to do another one is due only once a
 * different connection committed (`PRAGMA data_version`), this one wrote (`total_changes()`), the
 * configuration changed or the heartbeat passed.
 */
export class IdleTurnGate {
  private settled: Settled | null = null;
  constructor(private readonly db: Database, private readonly now: () => number = Date.now,
    private readonly heartbeatMs = IDLE_HEARTBEAT_MS) {}

  /** Other connections' commits; read before a turn's first query, so a commit during the turn is seen as new. */
  dataVersion(): number {
    return (this.db.query("PRAGMA data_version").get() as { data_version: number }).data_version;
  }
  /** Rows this connection has changed. */
  changes(): number {
    return (this.db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  }

  /** Whether nothing a turn reads has changed since the last settled one. */
  idle(inputs: string, rates: object | null): boolean {
    const last = this.settled;
    return !!last && last.inputs === inputs && last.rates === rates && this.now() < last.until
      && last.dataVersion === this.dataVersion() && last.changes === this.changes();
  }

  /**
   * Records a turn that left nothing to do. Called after the write lease was given back, whose own row is a
   * change of this connection; `dataVersion` is the one read before the turn.
   */
  settle(inputs: string, rates: object | null, dataVersion: number, failed = false): void {
    this.settled = { inputs, rates, dataVersion, changes: this.changes(),
      until: this.now() + (failed ? Math.min(FAILED_JOB_RETRY_MS, this.heartbeatMs) : this.heartbeatMs) };
  }
  /** The last turn left work: the next one runs. */
  reset(): void { this.settled = null; }
}
