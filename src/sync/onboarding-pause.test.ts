import { expect, test } from "bun:test";
import fs from "node:fs";
import { Database } from "../db/sqlite";
import { SyncCoordinator } from "./coordinator";
import { adaptersWith, createTestDatabase, noMirror, replaceClaudeRows, successfulNoop } from "./test-support";

test("pause completes the current vendor publication, preserves it, stops the next vendor and resumes the queue", async () => {
  const { directory, dbPath } = createTestDatabase();
  let allowed = true, claudeRuns = 0, grokRuns = 0;
  const coordinator = new SyncCoordinator({ dbPath, rootDir: directory,
    adapters: adaptersWith({ claude: async context => {
      claudeRuns++; replaceClaudeRows(context.stageDbPath, "completed-before-pause"); allowed = false;
      return { ...successfulNoop(), processedInputs: 1, skippedInputs: 0, writtenRows: 1,
        dirtyRange: { from: "2026-08-31T10:00:00.000Z", to: "2026-08-31T10:00:00.000Z" } };
    }, grok: async () => { grokRuns++; return successfulNoop(); } }),
    mirror: noMirror, sourceFingerprint: vendor => `unchanged-${vendor}`, configFingerprint: () => "fixed",
    archiveInputs: () => undefined, prepareStage: () => {}, refreshDerived: () => {}, canContinue: () => allowed,
  });
  const request = { trigger: "manual", mode: "incremental", scope: { kind: "vendors", vendors: ["claude", "grok"] } } as const;
  try {
    const first = await coordinator.enter({ ...request, scope: { kind: "vendors", vendors: ["claude", "grok"] } }).completion;
    expect(first.status).toBe("partial_success");
    expect(first.vendors.find(vendor => vendor.vendor === "claude")?.status).toBe("success");
    expect(first.vendors.find(vendor => vendor.vendor === "grok")?.status).toBe("pending");
    expect(grokRuns).toBe(0);
    expect(() => coordinator.enter({ ...request, scope: { kind: "vendors", vendors: ["claude", "grok"] } })).toThrow("paused");
    const published = new Database(dbPath, { readonly: true });
    try { expect(published.query("SELECT call_id FROM claude_events").all()).toEqual([{ call_id: "completed-before-pause" }]); }
    finally { published.close(); }
    allowed = true;
    const resumed = await coordinator.enter({ ...request, scope: { kind: "vendors", vendors: ["claude", "grok"] } }).completion;
    expect(resumed.status).toBe("success");
    expect(claudeRuns).toBe(1); expect(grokRuns).toBe(1);
  } finally { coordinator.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
