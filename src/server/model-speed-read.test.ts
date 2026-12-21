import { test, expect } from "bun:test";
import { Database } from "../db/sqlite";
import { MODEL_SPEED_SCHEMA } from "../db/model-speed-register";
import { buildAccountResolver } from "./account-resolver";
import { readModeSpeedHours } from "./model-speed-read";

test("whole timing hours preserve classified Codex execution instead of raw nullable speed", () => {
  const db = new Database(":memory:");
  try {
    db.exec(MODEL_SPEED_SCHEMA);
    const hour = Date.parse("2026-10-25T10:00:00Z") / 3600000;
    db.query(
      "INSERT INTO model_speed_state(provider,revision) VALUES('codex',1)",
    ).run();
    db.query(
      `INSERT INTO model_speed_hours(provider,key,source,identity,model,speed,effort,service_tier,billing,hour,calls,timed_calls,timed_out,timed_ms,timed_long_calls,timed_long_out,timed_long_ms)
 VALUES('codex','key','codex/main',NULL,'model',NULL,'high','default','allowance',?,40,40,40000,400000,40,40000,400000)`,
    ).run(hour);
    const resolver = buildAccountResolver([
      {
        provider: "codex",
        subject: "codex/main",
        value: "a",
        from: "2026-01-01T00:00:00Z",
        until: null,
        origin: "declared",
        firstSeen: null,
        lastSeen: null,
        readings: 0,
        evidence: "synthetic",
      },
    ]);
    const rows = readModeSpeedHours(db, resolver, "codex", "a", {
      since: "2026-10-25",
      until: "2026-10-25",
    });
    expect(rows.pending).toBe(false);
    expect(rows.hours).toHaveLength(1);
    expect(rows.hours[0]!.speed).toBe("standard");
    expect(rows.hours[0]!.effort).toBe("high");
    expect(rows.hours[0]!.timed_long_ms).toBe(400000);
  } finally {
    db.close();
  }
});
