import type { AppContext, SubscriptionAccount } from "./app-context-types";
import { loadAccountResolver, type IdentityDeclaration } from "./account-resolver";
import { claudeAccountId } from "./claude-gauge";
import { ledgerProviderOf, usageProviderIds } from "./subscription-accounting-adapters";

type Context = Pick<AppContext, "sqlite" | "codexDiscovery" | "vendorDiscovery" | "resolver"> & {
  accounts: { subscriptions?: readonly IdentityDeclaration[] };
};

export function usageProviderOf(vendor?: string): string | null {
  const name = (vendor || "codex").toLowerCase();
  return ["codex", "openai"].includes(name) ? "codex" : ledgerProviderOf(name)?.id ?? null;
}

/** Read-only additions to the report list. A discovered login never assigns past traffic to a source. */
export function detectedSubscriptions(ctx: Context): SubscriptionAccount[] {
  const declarations = ctx.accounts?.subscriptions ?? [];
  const declared = new Set(declarations.map(s => s.id?.trim().toLowerCase()));
  const candidates = new Map<string, SubscriptionAccount | null>();
  const add = (id: string, vendor: string) => {
    const key = id.trim().toLowerCase();
    if (!key || declared.has(key) || key.endsWith("::business") || key === "all" || key === "__all__"
      || vendor === "claude" && !claudeAccountId(key)) return;
    // Account-only filters cannot disambiguate a shared id across providers.
    if (!candidates.has(key)) candidates.set(key, { id, vendor });
    else if (candidates.get(key)?.vendor !== vendor) candidates.set(key, null);
  };
  for (const login of ctx.codexDiscovery?.accounts ?? []) add(login.id, "codex");
  for (const login of ctx.vendorDiscovery?.accounts ?? []) add(login.id, login.vendor);
  const resolver = ctx.resolver ?? (ctx.sqlite && loadAccountResolver(ctx.sqlite, declarations));
  if (resolver) for (const provider of usageProviderIds()) for (const id of resolver.accounts(provider)) {
    if (!declared.has(id) && resolver.plan(provider, id).ranges.length) add(id, provider);
  }
  return [...candidates.values()].filter((row): row is SubscriptionAccount => row !== null);
}

export function reportSubscriptions(ctx: AppContext): SubscriptionAccount[] {
  return [...(ctx.accounts.subscriptions ?? []), ...detectedSubscriptions(ctx)];
}

export function providerOfSubscription(ctx: Context, account: string): string | null {
  const id = account.trim().toLowerCase();
  const subscription = ctx.accounts?.subscriptions?.find(s => s.id?.trim().toLowerCase() === id)
    ?? detectedSubscriptions(ctx).find(s => s.id.trim().toLowerCase() === id);
  return subscription ? usageProviderOf(subscription.vendor) : null;
}
