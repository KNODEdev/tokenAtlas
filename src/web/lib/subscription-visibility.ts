import { useState } from "react";

export const INACTIVE_EXPANDED_KEY = "tokenatlas.rail.inactive";
export const RAIL_HIDDEN_KEY = "tokenatlas.rail.hidden.v1";
export const RAIL_PINNED_KEY = "tokenatlas.rail.pinned.v1";

interface Visibility {
  hidden: string[];
  pinned: string[];
  expanded: Record<string, boolean>;
}

export function readRailKeys(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))] : [];
  } catch { return []; }
}

function readVisibility(): Visibility {
  const expanded: Record<string, boolean> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(INACTIVE_EXPANDED_KEY) ?? "null");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed)) if (typeof value === "boolean") expanded[key] = value;
    }
  } catch { /* The default archive is collapsed. */ }
  return { hidden: readRailKeys(RAIL_HIDDEN_KEY), pinned: readRailKeys(RAIL_PINNED_KEY), expanded };
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the choice for this visit. */ }
}

/** One display preference for the rail and picker. Never filter the data used by reports. */
export function useSubscriptionVisibility() {
  const [state, setState] = useState(readVisibility);
  const { hidden, pinned, expanded } = state;
  const update = (next: Visibility) => {
    setState(next);
    if (next.hidden !== hidden) save(RAIL_HIDDEN_KEY, next.hidden);
    if (next.pinned !== pinned) save(RAIL_PINNED_KEY, next.pinned);
    if (next.expanded !== expanded) save(INACTIVE_EXPANDED_KEY, next.expanded);
  };
  const isExpanded = (group: string) => (expanded[group] ?? expanded["*"]) === true;
  const isHidden = (key: string) => hidden.includes(key);
  const isPinned = (key: string) => pinned.includes(key);
  const visible = (key: string, group: string, active: boolean) => !isHidden("group:" + group) && !isHidden(key)
    && (active || isPinned(key) || isExpanded(group));
  const toggleGroup = (key: string) => update({ ...state,
    hidden: isHidden(key) ? hidden.filter(id => id !== key) : [...hidden, key] });
  const toggleExpanded = (group: string) => update({ ...state, expanded: { ...expanded, [group]: !isExpanded(group) } });
  const reset = (key: string) => update({ ...state, hidden: hidden.filter(id => id !== key), pinned: pinned.filter(id => id !== key) });
  const toggleAccount = (key: string, group: string, active: boolean) => {
    const show = !visible(key, group, active);
    const followsStatus = active || isExpanded(group);
    // A check in a collapsed archive pins just this account. Undoing it restores the automatic rule.
    update({ ...state,
      hidden: !show && followsStatus ? [...hidden, key] : hidden.filter(id => id !== key),
      pinned: show && !followsStatus ? [...pinned, key] : pinned.filter(id => id !== key) });
  };
  const setInactive = (keys: string[], show: boolean) => {
    const inactive = new Set(keys);
    update({ expanded: show ? { "*": true } : {},
      hidden: hidden.filter(key => !inactive.has(key)), pinned: pinned.filter(key => !inactive.has(key)) });
  };
  return { visible, isHidden, isPinned, isExpanded, toggleExpanded, toggleAccount, toggleGroup, reset, setInactive };
}

export type SubscriptionVisibility = ReturnType<typeof useSubscriptionVisibility>;
