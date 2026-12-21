import { useMemo, useState } from "react";
import type { ApiProject, SubjectRow } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { EmptyState, GhostButton } from "../../components/ui";

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l").replace(/\\/g, "/");
}

function searchText(row: ApiProject | SubjectRow) {
  const fields = "repos" in row
    ? [row.group, ...row.repos]
    : row.matches.flatMap(rule => [rule.cwd, rule.repo, rule.project, rule.store]);
  return normalize([row.name, row.id, ...fields].join(" "));
}

export function useProjectSearch<T extends ApiProject | SubjectRow>(rows: T[]) {
  const [query, setQuery] = useState("");
  const normalized = normalize(query).trim();
  const active = normalized !== "";
  const index = useMemo(() => active ? rows.map(searchText) : [], [active, rows]);
  const matches = useMemo(() => {
    if (!normalized) return rows;
    const terms = normalized.split(/\s+/);
    return rows.filter((_, i) => terms.every(term => index[i]!.includes(term)));
  }, [rows, index, normalized]);
  return { matches, active, query, setQuery };
}

export function ProjectSearch({ query, setQuery, found, total, rules = false }: {
  query: string; setQuery: (value: string) => void; found: number; total: number; rules?: boolean;
}) {
  const { t } = useI18n();
  const label = t("Search projects", "Szukaj projektów");
  return (
    <div className="projects-search">
      <input type="search" className="ui-input" value={query} autoComplete="off"
        aria-label={label} placeholder={`${label}…`}
        title={rules ? t("Name, ID, path or rule", "Nazwa, ID, ścieżka lub reguła")
          : t("Name, ID, repository or group", "Nazwa, ID, repozytorium lub grupa")}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }} />
      <span className="projects-faint mono" role="status">
        {query.trim() && `${found} ${t("of", "z")} ${total}`}
      </span>
    </div>
  );
}

export function NoMatchingProjects({ clear }: { clear: () => void }) {
  const { t } = useI18n();
  return <EmptyState title={t("No matches.", "Brak dopasowań.")}
    action={<GhostButton onClick={clear}>{t("Clear filter", "Wyczyść filtr")}</GhostButton>} />;
}
