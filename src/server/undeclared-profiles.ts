import path from "node:path";
import type { SourceV2 } from "../config/accounts-v2";

export interface UndeclaredProfile { machine: string; home: string }

const homeKey = (home: string) => path.win32.resolve(home).toLowerCase();

/**
 * Profiles of a discovered account that no source declaration covers. Their limit is probed, but a
 * reading is owned only through a declared source, so the card would otherwise say nobody reads it.
 */
export function undeclaredProfiles(vendor: string, sources: readonly SourceV2[],
  profiles: ReadonlyArray<{ machine: string; home: string }>): UndeclaredProfile[] {
  const declared = new Set(sources.filter(s => (s.vendor ?? "codex") === vendor && s.source_home && s.machine)
    .map(s => `${s.machine!.toLowerCase()}|${homeKey(s.source_home!)}`));
  const seen = new Set<string>();
  const out: UndeclaredProfile[] = [];
  for (const p of profiles) {
    const key = `${p.machine.toLowerCase()}|${homeKey(p.home)}`;
    if (declared.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ machine: p.machine, home: p.home });
  }
  return out;
}
