# Styling vocabulary — tokenAtlas

Checked 2026-10-25 against the active source. The design contract is `paper-atlas.md`.

- Tokens: `src/web/components/ui.css` owns the paper-atlas theme, Plex type scale,
  spacing (`--s-*`), colours and corner tokens. `src/web/tokens.css` holds the retained
  base. Components use these shared CSS custom properties.
- Primitives: `Card`, `CardTitle`, `Facts`, `Fact`, `HelpDot`, `HelpBlock`, `Table`,
  `TableRow`, `Th`, `Td`, `EmptyState`, `LoadingCard`, `ErrorState`, `Tabs` and
  `AccountPeriodDrawer` in `src/web/components/ui.tsx` and the shared table modules.
- Composition: `.ui-open-row`, `.ui-open-row-button`, `.is-selected`,
  `.ui-detail-drawer`, `.mono` and the existing `.codex-models-*` share-track,
  composition-bar, legend-dot and coverage classes.
- Idiom: component stylesheets and token-based inline layout; global appearance
  belongs to the shared primitives. No colour/font/radius literals, uppercase
  styling, nested cards, offset shadows or mobile layouts.
- Current unit: Overview → Models and traffic, for Claude and Codex. The supplied
  screenshot is the layout reference. The shared model table and token composition
  reuse existing primitives; no new appearance tokens or primitives are needed.

The model table, its input definitions and the token composition are shared. Provider
adapters supply quantities and valuation availability. Calibration remains in Data
and calibration. Other screens and the application shell are outside this change.

2026-10-26: screen scope is the Project drawer's subscription split, using the owner's
attached table as the reference. Account rows expand into dated plan rows in the same
columns (the owner's explicit exception to the drawer-only detail convention).
`SubscriptionSplitTable.tsx`, its view model and period contracts own this change.
Reuse `TableRow`, `Td`, `SubscriptionName`, `Pill` and `.ui-disclosure`; indentation
uses `--s-9`. No new CSS, tokens, variants or primitives.
Owner decision, 2026-10-26: newest entries always appear first. Account rows use
latest activity; expanded plan periods and their tooltip history run newest first,
including multiple changes during the same day. Cost does not determine ordering.

2026-11-06: MetricReportHistory composes existing Tabs, HelpDot, Table and the drawer.
MetricHistoryChart uses the existing chart palette, axes and keyboard conventions;
its local stylesheet controls chart sizing, focus and layout. No new appearance
tokens or shared primitive variants. Chart and selected report precede the complete
revision table; observation dates run chronologically only inside the chart.

2026-12-22: the simple view (`screens/simple`, owner-approved mockup). Its pages compose
existing pieces: `.screen-head`, `Pill`, `Bar`, `KpiStrip`, `Table`, the rail's rows and
`ProbeShape`, `WindowChart`, `MonthsChart` and `UsageChart`. `Simple.css` carries layout
over tokens. One new control: `ViewSwitch` (`.shell-view`), the only switch whose chosen
option is filled with the accent, as the owner asked. Shared pieces changed: `WindowChart`
shows its unit tabs only with more than one unit, `MonthsChart` takes `ratioNote`, and
`ChartExportOffered` hides the image buttons on simple pages. Each page opens with one
conclusion sentence (`Claim`); figures come from the advanced view's own reports.
