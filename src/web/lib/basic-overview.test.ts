import { expect, test } from "bun:test";
import type { WindowProject, WindowProjectsResponse } from "../../shared/window-projects";
import { basicAmount, combineWindowProjects } from "./basic-overview";
const from = "2026-10-25T00:00:00.000Z", until = "2026-10-26T00:00:00.000Z";
const project = (tokens: number, price: number | null): WindowProject => ({ project_id: "atlas", name: "Atlas", tokens, calls: 1,
  api_usd: price, unpriced_calls: price === null ? 1 : 0, invalid_calls: 0, approximate_calls: 0, unknown_mode_tokens: 0,
  hours: [{ hour: from, tokens, calls: 1 }], models: [] });
const report = (account: string, rows: WindowProject[]): WindowProjectsResponse => ({ account, provider: "codex", from, until, projects: rows });
test("all-account project presentation preserves facts, partial prices and source objects", () => {
  const sources = [report("one", [project(120, 0.1)]), report("two", [project(80, 0.2)]), report("three", [project(50, null)])];
  const before = JSON.stringify(sources);
  const result = combineWindowProjects(sources, "__all__", from, until);
  expect(result.projects[0]).toMatchObject({ tokens: 250, calls: 3, api_usd: 0.3, unpriced_calls: 1 });
  expect(result.projects[0]!.hours).toEqual([{ hour: from, tokens: 250, calls: 3 }]);
  expect(JSON.stringify(sources)).toBe(before);
});
test("missing price stays missing; a measured zero stays zero", () => {
  expect(combineWindowProjects([report("one", [project(0, null)])], "one", from, until).projects[0]!.api_usd).toBeNull();
  expect(basicAmount(null, String, "No reading")).toBe("No reading");
  expect(basicAmount(0, String, "No reading")).toBe("0");
  expect(basicAmount(Number.NaN, String, "No reading")).toBe("No reading");
});
test("reports from different date scopes cannot be combined", () => {
  expect(() => combineWindowProjects([report("one", [])], "all", "2026-10-24T00:00:00.000Z", until)).toThrow("bounds");
});
