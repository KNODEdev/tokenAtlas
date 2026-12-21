import { cloudProfiles } from "../sync/claude-cloud-sync";
import { accessAllowed, initializeOnboarding, parseAccess, parsePreferences, readOnboarding, saveOnboarding } from "../config/onboarding";
import type { AppContext } from "./app-context-types";
import type { OnboardingAccess } from "../shared/onboarding";
import { locationsConfirmed } from "./server-bootstrap";

export function contextAccess(ctx: AppContext, scope?: keyof OnboardingAccess): boolean {
  // Small injected contexts used by register readers do not own an installation.
  return !ctx.dbPath || ctx.dbPath === ":memory:" || accessAllowed(ctx.dbPath, scope);
}
export function contextHistoryAccess(ctx: AppContext): boolean {
  return contextAccess(ctx, "localHistory") || contextAccess(ctx, "cloudHistory");
}
export async function handleOnboarding(ctx: AppContext, req: Request): Promise<Response> {
  if (!ctx.dbPath || ctx.dbPath === ":memory:") return Response.json({ error: "Installation database is unavailable" }, { status: 409 });
  initializeOnboarding(ctx.dbPath, locationsConfirmed(ctx.sqlite));
  const state = () => readOnboarding(ctx.dbPath!, ctx.onboardingInFlight?.() ?? false);
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname === "/api/onboarding") return Response.json(state(), { headers: { "Cache-Control": "no-store" } });
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  try {
    const body = await req.json() as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
    const next = state();
    let notify = false;
    if (url.pathname === "/api/onboarding") {
      next.access = parseAccess(body.access);
      if (next.access.cloudHistory && cloudProfiles(ctx.dbPath).length === 0)
        throw new Error("Choose a Claude profile in Sources before enabling cloud history. / Wybierz profil Claude w Źródłach przed włączeniem historii chmury.");
      if (body.preferences !== undefined) next.preferences = parsePreferences(body.preferences, next.preferences);
      next.required = false; next.confirmedAt = new Date().toISOString(); notify = true;
    } else if (url.pathname === "/api/onboarding/preferences") next.preferences = parsePreferences(body, next.preferences);
    else if (url.pathname === "/api/onboarding/background") {
      if (typeof body.paused !== "boolean" || Object.keys(body).some(key => key !== "paused")) throw new Error("Choose paused or running");
      notify = next.background.paused !== body.paused;
      next.background.paused = body.paused;
    } else return Response.json({ error: "Not found" }, { status: 404 });
    saveOnboarding(ctx.dbPath, next);
    if (notify) ctx.onboardingChanged?.();
    return Response.json(state(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }
}
