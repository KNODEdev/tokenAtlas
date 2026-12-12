import { expect, test } from "bun:test";
import shipped from "../../rate-cards.json";
import { priceCodexEvent, resolveCodexAccountingConfig, type CodexAccountingEvent } from "./codex-accounting-pricing";
import { codexCreditEquivalent, getVendorModelRate, type RateCard } from "./pricing";
import { codexLedgerReadContext } from "../db/codex-ledger-adapters";

const card = shipped as unknown as RateCard;
const config = resolveCodexAccountingConfig(card);

test("gpt-6.3-astra resolves dated API and credit rates from its 2026-12-11 launch", () => {
  const model = "gpt-6.3-astra";
  const event: CodexAccountingEvent = {
    model, speed: "standard", ts: "2026-12-11T00:00:00Z", in_tok: 2000, cached_in: 1000, cache_write: 0, out_tok: 1000,
  };
  expect(getVendorModelRate(card, "openai", model)).toMatchObject({ in_uncached: 8, in_cache_read: 0.4, out_total: 40 });
  expect(priceCodexEvent(config, event, "api_equivalent_usd").amount).toBeCloseTo((8 + 0.4 + 40) / 1000, 12);
  expect(priceCodexEvent(config, { ...event, speed: "fast", in_tok: 3000, cache_write: 1000 }, "api_equivalent_usd").amount)
    .toBeCloseTo(2 * (8 + 0.4 + 10 + 40) / 1000, 12);
  expect(priceCodexEvent(config, event, "chatgpt_credits").amount).toBeCloseTo(1.21, 12);
  expect(priceCodexEvent(config, { ...event, speed: "fast" }, "chatgpt_credits").amount).toBeCloseTo(2.42, 12);
  expect(codexCreditEquivalent(card, model, event.in_tok, event.cached_in, event.out_tok)).toBeCloseTo(1.21, 12);
  expect(priceCodexEvent(config, { ...event, ts: "2026-12-10T23:59:59Z" }, "api_equivalent_usd")).toMatchObject({ reason: "missing_rate" });

  const premium = { ...config, long_context_premium: true };
  const above = priceCodexEvent(premium, { ...event, in_tok: 272001, cached_in: 272000 }, "api_equivalent_usd");
  expect(above.long_context).toBe(true);
  expect(above.amount).toBeCloseTo((16 + 272000 * 0.8 + 1000 * 60) / 1e6, 12);
});

test("gpt-6.3-astra has no Ultrafast rate", () => {
  const { policy } = codexLedgerReadContext(card);
  for (const basis of ["chatgpt_credits", "api_equivalent_usd"] as const) {
    expect(policy.multiplier("gpt-6.3-astra", basis, "ultrafast", "2026-12-11")).toBeNull();
    expect(policy.multiplier("gpt-6.3-astra", basis, "fast", "2026-12-11")).toEqual({ n: 2n, d: 1n });
  }
});
