import { Database } from "../db/sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { databaseLocalStateRoot } from "../db/location";
import type { OnboardingAccess, OnboardingPreferences, OnboardingState } from "../shared/onboarding";

const scopes = ["localHistory", "accountLimits", "cloudHistory", "prices"] as const;
const closedAccess = (): OnboardingAccess => ({ localHistory: false, accountLimits: false, cloudHistory: false, prices: false });
export const onboardingFile = (database: string): string => path.join(databaseLocalStateRoot(database), "onboarding.json");
export const onboardingAdoptionFile = (database: string): string => path.join(databaseLocalStateRoot(database), "onboarding-adopted.json");
const defaults = (legacy = false): OnboardingState => ({ version: 1, required: !legacy, legacy, confirmedAt: null,
  access: legacy ? { localHistory: true, accountLimits: true, cloudHistory: true, prices: true } : closedAccess(),
  preferences: { experience: legacy ? "full" : "basic", subscriptionPanel: legacy ? "auto" : "compact", tourCompleted: false },
  background: { paused: false, pausing: false } });
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
export function parseAccess(value: unknown): OnboardingAccess {
  if (!object(value) || scopes.some(scope => typeof value[scope] !== "boolean") || Object.keys(value).some(key => !scopes.includes(key as typeof scopes[number])))
    throw new Error("Choose each access scope explicitly. / Wybierz każdy zakres dostępu.");
  return Object.fromEntries(scopes.map(scope => [scope, value[scope]])) as unknown as OnboardingAccess;
}
export function parsePreferences(value: unknown, previous: OnboardingPreferences): OnboardingPreferences {
  if (!object(value) || Object.keys(value).some(key => !["experience", "subscriptionPanel", "tourCompleted"].includes(key))
    || value.experience !== undefined && (typeof value.experience !== "string" || !["basic", "full"].includes(value.experience))
    || value.subscriptionPanel !== undefined && (typeof value.subscriptionPanel !== "string" || !["auto", "compact", "full", "hidden"].includes(value.subscriptionPanel))
    || value.tourCompleted !== undefined && typeof value.tourCompleted !== "boolean") throw new Error("Invalid display preferences");
  return { ...previous, ...value } as OnboardingPreferences;
}
/** Missing/corrupt permission records never grant access. Legacy compatibility is recorded once before creating a new database. */
export function readOnboarding(database: string, inFlight = false): OnboardingState {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(onboardingFile(database), "utf8"));
    if (!object(value) || value.version !== 1 || typeof value.required !== "boolean" || typeof value.legacy !== "boolean"
      || value.confirmedAt !== null && (typeof value.confirmedAt !== "string" || !Number.isFinite(Date.parse(value.confirmedAt)))
      || !object(value.background) || typeof value.background.paused !== "boolean") return defaults();
    const access = parseAccess(value.access), preferences = parsePreferences(value.preferences, defaults().preferences);
    if (!value.required && !value.legacy && value.confirmedAt === null) return defaults();
    return { version: 1, required: value.required, legacy: value.legacy, confirmedAt: value.confirmedAt as string | null,
      access: value.required ? closedAccess() : access, preferences,
      background: { paused: value.background.paused, pausing: value.background.paused && inFlight } };
  } catch { return defaults(); }
}
export function saveOnboarding(database: string, state: OnboardingState): void {
  const file = onboardingFile(database), staged = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    const fd = fs.openSync(staged, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ ...state, background: { paused: state.background.paused, pausing: false } }, null, 2) + "\n"); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(staged, file);
  } finally { fs.rmSync(staged, { force: true }); }
}
const ADOPTION_KEY = "setup:onboarding-adopted-v1";
function databaseAdopted(database: string): boolean {
  if (!fs.existsSync(database)) return false;
  let sqlite: Database | undefined;
  try { sqlite = new Database(database, { readonly: true }); return !!sqlite.query("SELECT 1 FROM meta WHERE key=?").get(ADOPTION_KEY); }
  catch { return true; } finally { sqlite?.close(); }
}
/** The owned server stamps existing metadata; restoring the database without sidecars stays closed. */
export function stampOnboardingAdoption(sqlite: Database): void {
  sqlite.query("INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)").run(ADOPTION_KEY, "1");
}
export function legacyInstallation(database: string): boolean {
  if (!fs.existsSync(database)) return false;
  let sqlite: Database | undefined;
  try {
    sqlite = new Database(database, { readonly: true });
    try { if (sqlite.query("SELECT 1 FROM meta WHERE key='setup:locations-confirmed'").get()) return true; } catch { }
    for (const table of ["events", "claude_events", "oc_events", "grok_events", "gemini_events", "probe_windows"])
      try { if (sqlite.query(`SELECT 1 FROM ${table} LIMIT 1`).get()) return true; } catch { }
    return false;
  } catch { return false; } finally { sqlite?.close(); }
}
export function initializeOnboarding(database: string, legacy: boolean): void {
  const file = onboardingFile(database), marker = onboardingAdoptionFile(database);
  if (fs.existsSync(file)) {
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, JSON.stringify({ version: 1 }) + "\n", { flag: "wx", mode: 0o600 });
    return;
  }
  const adopted = fs.existsSync(marker) || databaseAdopted(database);
  fs.mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, JSON.stringify({ version: 1 }) + "\n", { flag: "wx", mode: 0o600 });
  saveOnboarding(database, defaults(legacy && !adopted && legacyInstallation(database)));
}
export function accessAllowed(database: string, scope?: keyof OnboardingAccess): boolean {
  const state = readOnboarding(database);
  return !state.required && !state.background.paused && (!scope || state.access[scope]);
}
export function requireAccess(database: string, scope?: keyof OnboardingAccess): void {
  if (!accessAllowed(database, scope)) throw new Error("Access not confirmed or background work paused. / Potwierdź dostęp lub wznów pracę.");
}

export function historyAccessAllowed(database: string): boolean {
  return accessAllowed(database, "localHistory") || accessAllowed(database, "cloudHistory");
}
export function cloudOnlyHistory(database: string): boolean {
  const state = readOnboarding(database);
  return !state.required && !state.access.localHistory && state.access.cloudHistory;
}
