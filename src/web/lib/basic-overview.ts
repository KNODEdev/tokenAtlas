import type { WindowProject, WindowProjectsResponse } from "../../shared/window-projects";
import { addDecimalAmounts } from "../../shared/decimal-amount";

/** Additive presentation of the same saved account reports; no pricing or limit estimates. */
export function combineWindowProjects(reports: readonly WindowProjectsResponse[], account: string, from: string, until: string): WindowProjectsResponse {
  const projects = new Map<string | null, WindowProject>();
  for (const report of reports) {
    if (Date.parse(report.from) !== Date.parse(from) || Date.parse(report.until) !== Date.parse(until))
      throw new Error("Project report bounds do not match the selected range");
    for (const source of report.projects) {
      const previous = projects.get(source.project_id);
      if (!previous) { projects.set(source.project_id, { ...source, hours: source.hours.map(hour => ({ ...hour })), models: [] }); continue; }
      previous.tokens += source.tokens; previous.calls += source.calls;
      previous.api_usd = previous.api_usd === null && source.api_usd === null ? null
        : Number(addDecimalAmounts(String(previous.api_usd ?? 0), String(source.api_usd ?? 0)));
      previous.unpriced_calls += source.unpriced_calls; previous.invalid_calls += source.invalid_calls;
      previous.approximate_calls += source.approximate_calls; previous.unknown_mode_tokens += source.unknown_mode_tokens;
      const hours = new Map(previous.hours.map(hour => [hour.hour, hour]));
      for (const hour of source.hours) {
        const existing = hours.get(hour.hour);
        if (existing) { existing.tokens += hour.tokens; existing.calls += hour.calls; }
        else hours.set(hour.hour, { ...hour });
      }
      previous.hours = [...hours.values()].sort((a, b) => a.hour.localeCompare(b.hour));
    }
  }
  return { account, provider: reports.length === 1 ? reports[0]!.provider : "all", from, until,
    projects: [...projects.values()].sort((a, b) => b.tokens - a.tokens) };
}
export function basicAmount(value: number | null | undefined, format: (value: number) => string, missing: string) {
  return value == null || !Number.isFinite(value) ? missing : format(value);
}
