import type { CalendarGranularity } from "../../lib/api";
import { calendarDateLabels } from "../../lib/chart-dates";
import { translate } from "../../lib/i18n";

const bucketTime = (bucket: string) => Date.parse(/^\d{4}-\d{2}$/.test(bucket) ? `${bucket}-01T00:00:00Z` : bucket);

/** Axis labels under the bars: months by name, days and weeks by the shared calendar format. */
export function bucketAxisLabels(buckets: string[], granularity: CalendarGranularity, locale: string): (string | null)[] {
  if (granularity !== "month") return calendarDateLabels(buckets, locale);
  const times = buckets.map(bucketTime);
  const years = new Set(times.filter(Number.isFinite).map((time) => new Date(time).getUTCFullYear()));
  const format = new Intl.DateTimeFormat(locale, { month: "short", ...(years.size > 1 ? { year: "2-digit" } : {}), timeZone: "UTC" });
  return times.map((time) => (Number.isFinite(time) ? format.format(time) : null));
}

/** Head of the hover card: the whole period in words. */
export function bucketTitle(bucket: string, granularity: CalendarGranularity, locale: string): string {
  const time = bucketTime(bucket);
  if (!Number.isFinite(time)) return bucket;
  if (granularity === "month") return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(time);
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(time);
  return granularity === "week" ? `${translate("week of", "tydzień od")} ${day}` : day;
}

/** A value axis from zero: a round step (1, 2, 2.5 or 5 × 10^n) and a top that is a whole number of steps. */
export function valueAxis(max: number, steps = 4): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] };
  const raw = max / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((f) => f * power >= raw * (1 - 1e-9))! * power;
  const count = Math.max(1, Math.ceil(max / step - 1e-9));
  return { top: count * step, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) };
}

/** Plot frame shared by the drawer's history charts, in pixels of the measured card width. */
export function plotFrame(width: number, height: number, count: number) {
  const left = 52;
  const right = 8;
  const top = 22;
  const bottom = height - 24;
  const slot = Math.max(1, width - left - right) / Math.max(count, 1);
  const barW = Math.max(2, Math.min(slot * 0.6, 64));
  return { left, right: width - right, top, bottom, plotH: bottom - top, slot, barW,
    center: (index: number) => left + index * slot + slot / 2 };
}
