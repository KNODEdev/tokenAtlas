import { Database } from "../db/sqlite";
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accessAllowed, initializeOnboarding, onboardingFile, parseAccess, parsePreferences, readOnboarding, saveOnboarding, stampOnboardingAdoption } from "./onboarding";

function fixture(run: (database: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-onboarding-"));
  try { run(path.join(root, "atlas.sqlite")); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function legacyDatabase(database: string) {
  const sqlite = new Database(database);
  sqlite.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);INSERT INTO meta VALUES('setup:locations-confirmed','2026-01-01')"); sqlite.close();
}
const selected = { localHistory: true, accountLimits: false, cloudHistory: false, prices: false };
describe("durable onboarding", () => {
  test("new installation, absence, invalid records and unknown permission versions fail closed", () => fixture(database => {
    expect(readOnboarding(database).required).toBe(true);
    initializeOnboarding(database, false);
    expect(readOnboarding(database).preferences.experience).toBe("basic");
    for (const malformed of ["{", "null", JSON.stringify({ version: 2, required: false }),
      JSON.stringify({ ...readOnboarding(database), required: false, confirmedAt: null })]) {
      fs.writeFileSync(onboardingFile(database), malformed);
      expect(accessAllowed(database)).toBe(false);
      initializeOnboarding(database, true);
      expect(accessAllowed(database)).toBe(false);
    }
  }));
  test("losing the permission record after adoption cannot grant legacy access", () => fixture(database => {
    initializeOnboarding(database, false);
    const state = readOnboarding(database);
    saveOnboarding(database, { ...state, required: false, confirmedAt: new Date().toISOString(), access: selected });
    fs.writeFileSync(database, "new installation already has a database");
    fs.rmSync(onboardingFile(database));
    initializeOnboarding(database, true);
    expect(readOnboarding(database)).toMatchObject({ required: true, legacy: false });
    expect(accessAllowed(database, "cloudHistory")).toBe(false);
  }));
  test("a restored adopted database without any local-state directory stays closed", () => fixture(database => {
    initializeOnboarding(database, false);
    const sqlite = new Database(database);
    sqlite.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT)");
    stampOnboardingAdoption(sqlite); sqlite.close();
    const state = readOnboarding(database);
    saveOnboarding(database, { ...state, required: false, confirmedAt: new Date().toISOString(), access: selected });
    fs.rmSync(path.dirname(onboardingFile(database)), { recursive: true, force: true });
    initializeOnboarding(database, true);
    expect(readOnboarding(database).required).toBe(true);
    expect(accessAllowed(database, "cloudHistory")).toBe(false);
  }));
  test("an empty migrated database is not evidence of an existing installation", () => fixture(database => {
    const sqlite = new Database(database);
    sqlite.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE events(id INTEGER PRIMARY KEY)"); sqlite.close();
    initializeOnboarding(database, true);
    expect(readOnboarding(database)).toMatchObject({required:true,legacy:false,preferences:{experience:"basic"}});
    expect(accessAllowed(database,"accountLimits")).toBe(false);
  }));
  test("an explicit selection survives new reads and grants only the selected scope", () => fixture(database => {
    initializeOnboarding(database, false);
    const state = readOnboarding(database);
    saveOnboarding(database, { ...state, required: false, confirmedAt: new Date().toISOString(), access: selected });
    expect(accessAllowed(database, "localHistory")).toBe(true);
    for (const scope of ["accountLimits", "cloudHistory", "prices"] as const) expect(accessAllowed(database, scope)).toBe(false);
    expect(readOnboarding(database).access).toEqual(selected);
  }));
  test("legacy installations keep full behavior without fabricated past consent", () => fixture(database => {
    legacyDatabase(database);
    initializeOnboarding(database, true);
    expect(readOnboarding(database)).toMatchObject({ required: false, legacy: true, confirmedAt: null, preferences: { experience: "full" } });
    expect(accessAllowed(database, "cloudHistory")).toBe(true);
    initializeOnboarding(database, false);
    expect(readOnboarding(database).legacy).toBe(true);
  }));
  test("pause persists and reports pausing only until real work reaches its boundary", () => fixture(database => {
    legacyDatabase(database);
    initializeOnboarding(database, true);
    const initial = readOnboarding(database);
    saveOnboarding(database, { ...initial, background: { paused: true, pausing: true } });
    expect(readOnboarding(database, true).background).toEqual({ paused: true, pausing: true });
    expect(readOnboarding(database).background).toEqual({ paused: true, pausing: false });
    expect(accessAllowed(database, "localHistory")).toBe(false);
    const resumed = readOnboarding(database);
    saveOnboarding(database, { ...resumed, background: { paused: false, pausing: false } });
    expect(readOnboarding(database).access).toEqual(initial.access);
    expect(accessAllowed(database, "localHistory")).toBe(true);
  }));
  test("UI preferences do not grant access and malformed scope choices are rejected", () => fixture(database => {
    initializeOnboarding(database, false);
    const state = readOnboarding(database);
    const preferences = parsePreferences({ experience: "full", tourCompleted: true }, state.preferences);
    saveOnboarding(database, { ...state, preferences });
    expect(accessAllowed(database)).toBe(false);
    expect(() => parseAccess({ localHistory: true })).toThrow();
    expect(() => parseAccess({ ...selected, prices: "true" })).toThrow();
    expect(() => parseAccess({ ...selected, future: true })).toThrow();
    expect(() => parsePreferences({ access: selected }, preferences)).toThrow();
    expect(() => parsePreferences({ experience: ["full"] }, preferences)).toThrow();
    expect(() => parsePreferences({ subscriptionPanel: ["full"] }, preferences)).toThrow();
    expect(() => parsePreferences({ experience: {} }, preferences)).toThrow();
    expect(() => parsePreferences({ subscriptionPanel: {} }, preferences)).toThrow();
    fs.writeFileSync(onboardingFile(database), JSON.stringify({ ...readOnboarding(database), required:false,
      confirmedAt:new Date().toISOString(), preferences:{...preferences,experience:["full"]} }));
    expect(readOnboarding(database).required).toBe(true);
  }));
});
