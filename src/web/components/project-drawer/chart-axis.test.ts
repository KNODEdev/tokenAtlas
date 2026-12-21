import { expect, test } from "bun:test";
import { bucketAxisLabels, bucketTitle, valueAxis } from "./chart-axis";

test("value axis rounds up to a whole number of readable steps", () => {
  expect(valueAxis(49.64)).toEqual({ top: 60, ticks: [0, 20, 40, 60] });
  expect(valueAxis(120)).toEqual({ top: 150, ticks: [0, 50, 100, 150] });
  expect(valueAxis(696)).toEqual({ top: 800, ticks: [0, 200, 400, 600, 800] });
  expect(valueAxis(0)).toEqual({ top: 1, ticks: [0, 1] });
});

test("month buckets are named, with the year only when the range crosses one", () => {
  expect(bucketAxisLabels(["2026-08", "2026-09", "2026-10"], "month", "en")).toEqual(["Aug", "Sep", "Oct"]);
  // ICU versions differ on the apostrophe before a two-digit year.
  expect(bucketAxisLabels(["2025-12", "2026-01"], "month", "en")).toEqual([
    expect.stringMatching(/^Dec ['’]?25$/),
    expect.stringMatching(/^Jan ['’]?26$/),
  ]);
  expect(bucketTitle("2026-10", "month", "en")).toBe("October 2026");
  expect(bucketTitle("2026-08-03", "week", "en")).toBe("week of Aug 3, 2026");
});
