# tokenAtlas

Desktop analytics for AI coding usage: compare models, projects, subscriptions,
billing cycles and observed limits from one local history.

Explore the product and illustrated guide at [tokenatlas.dev](https://tokenatlas.dev/).

This is the initial public source snapshot, under active development. See
[VERIFICATION.md](VERIFICATION.md) for the locally checked scope and limitations.

## What you can explore

- Usage by model and project, including token counts and cache usage.
- Subscription costs, billing cycles and observed usage limits.
- API-equivalent costs alongside allocated subscription costs.
- Model speed and time to first token, where the source provides verified measurements.

tokenAtlas keeps provider originals in an archive and calculates a local SQLite
register incrementally. The dashboard reads prepared results. API-equivalent
cost, allocated subscription cost and provider-reported percentages are distinct
measures; missing evidence is not treated as zero or an invoice.

### Automatic account detection

Reports recognize signed-in profiles and accounts recorded in the login history.
An account can appear in **Overview → Projects** without a manual subscription
entry. Switching accounts keeps earlier usage with its recorded owner. A new
login alone cannot identify earlier sessions. If two providers use the same
account ID, a manual declaration resolves which provider to use.

### Your share of a shared account

In **Settings → Accounts**, select the shared account, enable **Partial account**,
choose a **Reference account** from the same provider on the same plan, and
select **Save**. Choose a reference whose entire usage you record.

**Mine** estimates how much of the full limit this computer used across all
profiles of the selected account. The setting applies to past windows and
continues after each reset. If the reset time is uncertain, the estimate stops
at the last matching meter reading. Hover over the estimate for details.
If the meter was monitored and no calls were recorded on this computer,
**Mine** shows **0%** and the full meter reading goes to **Other usage**.
This split needs no reference. Missing monitoring evidence, uncertain call
ownership or local calls without any prices leave a dash. Estimates can change
as the reference meter updates.

### Account visibility

Inactive accounts start collapsed. Expand a provider’s inactive group to see its
history, or open **Subscription settings** beside **Subscriptions** and check
just the accounts to keep visible. **Show all** and **Hide all** apply to inactive
accounts. Use the crossed-out eye on a card to hide it, or ↺ in settings to
restore automatic visibility.

The subscription picker follows the same preferences. Search or choose
**Show hidden accounts** to open a hidden account temporarily. These choices
stay in this browser and leave history, totals and reference accounts intact.

### Your share of a limit

In **Settings → Accounts**, choose a shared account, enable **Partial account**,
select a **Reference account** whose usage is fully recorded, and save. This
preference applies to this computer. The account meter keeps its provider reading.
**Mine ≈** estimates how much of the full allowance the profiles on this computer
used. Hover over the estimate to see the reference period and API-equivalent values.
**Limits → Capacity → Over time** and **Cycles** show the breakdown on a 0–100%
scale. The solid segment is this computer's estimated share, the striped segment
is other usage, and the light segment is the unused allowance.
In **Overview**, the bar follows the selected window. On the percentage chart,
**Whole account** follows the provider's meter. **Mine ≈** tracks this computer's
cumulative priced usage at each recorded reading, on the same full-limit scale.
If the readings cannot be attributed to this computer, only the bar shows the estimate.

Each counter uses a matching plan and allowance regime. The reference is the
current cycle once it exceeds 15%, otherwise the last completed 0–100% cycle.
The same reference applies to the cycle list in **Limits → Capacity**. Missing
prices, incomplete records and differences in model usage can affect estimates.
When the estimate is up to 25% above the account reading, the whole reading is shown
as yours and the tooltip gives the raw estimate. A larger difference suggests a wrong
or outdated reference. **Mine —** indicates an unavailable estimate.

## Existing integrations

The source includes integrations for Codex, Claude Code, OpenCode, Grok and
Gemini / Antigravity. Integration coverage varies by tool and available source data;
inclusion does not mean that every metric or quota reader is available.

Gemini / Antigravity and Grok already have import and limit-reading components,
with further work planned below. Gemini CLI account discovery does not currently
have a connected quota reader. Verified time-to-first-token measurements are
currently available for Codex; other sources remain unmeasured for this metric.

Claude Code cloud history requires valid CLI sign-in and a trusted-device credential
for the same profile. Failed imports can leave usage and cost comparisons incomplete;
the app reports them in its status and cloud import details drawer. See the
[Claude cloud import guide](docs/claude-cloud.md) for access, recovery and measurement limits.

## Planned development

We are developing tokenAtlas into a shared place to compare usage across AI tools:

- **Refine Gemini / Antigravity and Grok integrations:** improve data collection,
  limit readings and measurement coverage.
- **Expand integrations:** bring in measurements from additional tools and providers,
  and extend coverage of their models.
- **Extend performance measurements:** broaden speed and time-to-first-token
  coverage where sources provide reliable evidence.

These are development directions, with no committed release dates. Integrations
will expand incrementally as provider data becomes available and can be verified.
Suggest a source or describe a missing measurement in
[GitHub Issues](https://github.com/KNODEdev/tokenAtlas/issues).

## Project information

- License: [Apache-2.0](LICENSE), with attribution in [NOTICE](NOTICE)
- Data handling: [PRIVACY.md](PRIVACY.md)
- Private vulnerability reports: [SECURITY.md](SECURITY.md)
- Contributions: [CONTRIBUTING.md](CONTRIBUTING.md)

## Requirements

Windows is the currently verified desktop development path. The launcher uses
PowerShell, curl and Bun. Building the native parser from source requires stable
Rust and the Visual Studio C++ build tools with Windows SDK. `_dev.bat` can use a
published parser only when its source hash and SHA-256 match the release manifest.
Availability of that binary must be verified for the public release; source builds
are the fallback. macOS and Linux native sources exist, but this preparation does
not certify their installation or runtime. Mobile is not a supported target.

Use a current Bun compatible with the committed lockfile. This preparation was
checked with the versions recorded in [VERIFICATION.md](VERIFICATION.md).

## Archive size and restoring conversations

`TOKENATLAS_ARCHIVE_COMPRESSION=1` in `.env` packs conversations that have not changed
for a day (`.jsonl.zst`). Reading, growth and full or partial recalculation work directly
on packed files. `bun run archive:compress` shows what would be packed now.

The archive also keeps conversations that Codex or Claude has since deleted. To bring some
back, with either app open or closed:

```powershell
bun run archive:restore list --project myproject --from 2026-09-01
bun run archive:restore apply --id 1a2b3c4d
```

`list` changes nothing. `apply` returns each conversation to the folder it came from,
never replaces an existing file, and its usage is not counted again. Codex threads get
their names back when the `codex` command is available. Conversations of another computer
are restored on that computer.

## Setting up on a new machine

1. On [GitHub](https://github.com/KNODEdev/tokenAtlas), choose **Code → Download ZIP**
   and extract the complete archive to a writable local directory on Windows.
2. The launcher downloads the matching Windows x64 parser automatically and checks
   its SHA-256. Rust/MSVC is needed only when building the parser from source.
3. Run `_dev.bat`. It checks dependencies, prepares the parser, builds the web
   interface and starts the local server.
4. Open `http://127.0.0.1:7331`. On a new installation the first screen lists what
   tokenAtlas will copy and which hosts it will contact; nothing is copied or sent
   until you agree there. The folders can be changed under **Change folders**.
   Configure account history and subscriptions in Settings.

If the port is already occupied, the launcher stops without terminating the
application using it. Close that application yourself before starting tokenAtlas.

An existing `.env` is not required. `.env.example` documents optional overrides.
OneDrive is optional. Keep the database on local storage, outside the source
archive. Never import another user's account declarations or database.

Choose the local database folder during setup or in Settings. The installation saves that
choice in private `tokenatlas.local.json`; machine identity and local preferences live in
`local-state/` beside the selected database. Moving the database through Settings also copies
that state and keeps the original as recovery evidence. Existing managed `.env` selections
are migrated automatically; manual environment setup is not required.

Do not expose the local API to a public network. Provider sessions and archives
can contain conversation text and credentials; review [PRIVACY.md](PRIVACY.md)
before connecting or sharing data. Back up private data before upgrades.

Local agents can read [provider limits in one GET](docs/agent-limits.md) using
`/api/ai/v1/limits` with existing account access. No provider request runs on demand.

## Local verification

From the source directory, with Bun and Rust/MSVC installed:

```powershell
bun install --frozen-lockfile
bun run typecheck
bun test ./src ./scripts --timeout 30000
cargo test --locked --manifest-path native/tokenatlas-parse/Cargo.toml
cargo test --locked --manifest-path native/tokenatlas-monitor/Cargo.toml
bun run build:web
```

Run builds and installation trials in a disposable copy: `build:web` writes to
`public/`, and starting the server can create or migrate the selected database.
Tests that explicitly require private integration data do not establish a clean
installation pass when that data is absent. Verification is local; this project
does not use GitHub Actions.

The 30-second default test budget accommodates integration cases that migrate
synthetic databases and start native processes on Windows. Explicit performance
assertions and individual test budgets still apply.

## License, attribution and support

Project-owned code, including the native parser and monitor, is offered under
Apache-2.0. Third-party dependencies and fonts retain their licenses; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `licenses/`.
The project name and logo follow [TRADEMARKS.md](TRADEMARKS.md); the code license
does not imply endorsement of a fork. Contributions retain their authorship.

The program is provided without warranty under its license. Calculated figures
are analytical observations and estimates, not provider billing statements.
Support is voluntary: [SUPPORT.md](SUPPORT.md). Report ordinary bugs with a small,
synthetic reproduction and include the source version and checks you ran.
