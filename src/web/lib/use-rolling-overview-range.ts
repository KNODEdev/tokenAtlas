import { useEffect, useMemo, useState } from "react";

const RANGE_REFRESH_MS = 60_000;

/** Advance only the live All overview; historical account windows retain their saved bounds. */
export function useRollingOverviewRange(active: boolean, minutes: number): { from: string; until: string } | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const advance = () => setNow(Date.now());
    advance();
    const timer = setInterval(advance, RANGE_REFRESH_MS);
    window.addEventListener("focus", advance);
    return () => { clearInterval(timer); window.removeEventListener("focus", advance); };
  }, [active]);
  return useMemo(() => active ? {
    from: new Date(now - minutes * 60_000).toISOString(), until: new Date(now).toISOString(),
  } : null, [active, minutes, now]);
}
