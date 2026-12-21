import { expect, test } from "bun:test";
import shipped from "../../rate-cards.json";
import { priceCodexEvent, resolveCodexAccountingConfig, type CodexAccountingEvent } from "./codex-accounting-pricing";
import { codexCreditEquivalent, getVendorModelRate, type RateCard } from "./pricing";
import { codexLedgerReadContext } from "../db/codex-ledger-adapters";

const card = shipped as unknown as RateCard;
const config = resolveCodexAccountingConfig(card);

test.each([
  { model: "gpt-6.2-astra", input: 8, cached: 0.4, write: 10, output: 40, credits: 1.21 },
  { model: "gpt-6.2-sol", input: 2, cached: 0.1, write: 2.5, output: 10, credits: 0.3025 },
])("$model resolves dated API and credit rates", ({ model, input, cached, write, output, credits }) => {
  const event: CodexAccountingEvent = {
    model, speed: "standard", ts: "2026-11-17T12:00:00Z", in_tok: 2000, cached_in: 1000, cache_write: 0, out_tok: 1000,
  };
  expect(getVendorModelRate(card, "openai", model)).toMatchObject({ in_uncached: input, in_cache_read: cached, out_total: output });
  expect(priceCodexEvent(config, event, "api_equivalent_usd").amount).toBeCloseTo((input + cached + output) / 1000, 12);
  expect(priceCodexEvent(config, { ...event, speed: "fast", in_tok: 3000, cache_write: 1000 }, "api_equivalent_usd").amount)
    .toBeCloseTo(2 * (input + cached + write + output) / 1000, 12);
  expect(priceCodexEvent(config, event, "chatgpt_credits").amount).toBeCloseTo(credits, 12);
  expect(priceCodexEvent(config, { ...event, speed: "fast" }, "chatgpt_credits").amount).toBeCloseTo(2 * credits, 12);
  expect(codexCreditEquivalent(card, model, event.in_tok, event.cached_in, event.out_tok)).toBeCloseTo(credits, 12);
  expect(priceCodexEvent(config, { ...event, ts: "2026-11-16T23:59:59Z" }, "api_equivalent_usd")).toMatchObject({ reason: "missing_rate" });
  expect(priceCodexEvent(config, { ...event, speed: "future-tier" }, "api_equivalent_usd")).toMatchObject({ reason: "unknown_speed" });

  const premium = { ...config, long_context_premium: true };
  const boundary = { ...event, in_tok: 272000, cached_in: 272000 };
  expect(priceCodexEvent(premium, boundary, "api_equivalent_usd").long_context).toBe(false);
  const above = priceCodexEvent(premium, { ...boundary, in_tok: 272001 }, "api_equivalent_usd");
  expect(above.long_context).toBe(true);
  expect(above.amount).toBeCloseTo((2 * input + 272000 * 2 * cached + 1000 * 1.5 * output) / 1e6, 12);
});

test("Fast credit rates change only from the new period and preserve Standard and API factors", () => {
  const { policy } = codexLedgerReadContext(card);
  for (const model of ["gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol", "gpt-6.1-terra"]) {
    expect(policy.multiplier(model, "chatgpt_credits", "fast", "2026-11-29")).toEqual({ n: 5n, d: 2n });
    expect(policy.multiplier(model, "chatgpt_credits", "fast", "2026-11-30")).toEqual({ n: 2n, d: 1n });
    expect(policy.multiplier(model, "chatgpt_credits", "standard", "2026-11-30")).toEqual({ n: 1n, d: 1n });
    expect(policy.multiplier(model, "api_equivalent_usd", "fast", "2026-11-30")).toEqual({ n: 2n, d: 1n });
  }
});

test("Ultrafast rules begin on each supported model's launch date", () => {
  const { policy } = codexLedgerReadContext(card);
  expect(policy.classify("ultrafast", "2026-09-28")).toBeNull();
  expect(policy.classify("ultrafast", "2026-09-29")).toBe("ultrafast");
  for (const basis of ["chatgpt_credits", "api_equivalent_usd"] as const) {
    expect(policy.multiplier("gpt-6-astra", basis, "ultrafast", "2026-09-29")).toEqual({ n: 6n, d: 1n });
    expect(policy.multiplier("gpt-6.1-sol", basis, "ultrafast", "2026-10-07")).toBeNull();
    expect(policy.multiplier("gpt-6.1-sol", basis, "ultrafast", "2026-10-08")).toEqual({ n: 6n, d: 1n });
    for (const model of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
      expect(policy.multiplier(model, basis, "ultrafast", "2026-11-16")).toBeNull();
      expect(policy.multiplier(model, basis, "ultrafast", "2026-11-17")).toEqual({ n: 3n, d: 1n });
      expect(policy.multiplier(model, basis, "ultrafast", "2027-02-28")).toEqual({ n: 3n, d: 1n });
      expect(policy.multiplier(model, basis, "ultrafast", "2027-03-01")).toEqual({ n: 6n, d: 1n });
    }
  }
});
