# Local provider limits for agents · v1

Use one request when asked about allowance on this computer. The default local port is 7331.

```powershell
curl.exe --noproxy "*" --max-time 3 http://127.0.0.1:7331/api/ai/v1/limits
```

For Dot, expose this single GET through an **already authorized local tool** on the
tokenAtlas computer. Fix the URL and method, accept no arguments, disable redirects
and return only the v1 JSON. A remote agent needs a user-approved local connector.
If none is available, report that access is unavailable. Leave the loopback binding,
permissions and sign-ins unchanged. Do not tunnel, fall back to raw account endpoints,
poll continuously or switch profiles.

The existing host, onboarding, location confirmation, pause and `accountLimits`
checks apply. A browser must be same-origin. A 403 means stop. A 404 can mean an
older server. A 503 means the snapshot is unavailable. Query parameters return 400.
There is no new authentication layer. Other local processes with access to the
server can also read these figures.

## Reading the result

Synthetic example with one account and one counter

```json
{
  "schema_version": 1,
  "as_of": "2026-10-12T10:02:00.000Z",
  "generated_at": "2026-10-12T10:01:00.000Z",
  "status": "ready",
  "accounts": [{
    "account_ref": "2159a578cb6d1bcdf61245e1",
    "provider": "codex",
    "profiles": ["Codex PAT"],
    "plan": "codex-pro-5x",
    "declaration_conflict": false,
    "clock_warning": false,
    "last_error_at": null,
    "limits_truncated": false,
    "limits": [{
      "source": "provider_meter", "kind": "primary", "group": "codex", "scope": null,
      "window_minutes": 10080, "plan": "codex-pro-5x",
      "measured_at": "2026-10-12T10:00:00.000Z",
      "resets_at": "2026-10-17T15:00:00.000Z", "freshness": "fresh",
      "used_percent": 18, "remaining_percent": 82,
      "own_estimated_percent": 12, "other_estimated_percent": 6,
      "share": {
        "status": "estimated", "reason": null,
        "source": "published_local_traffic_and_reference",
        "window_start": "2026-10-10T15:00:00.000Z",
        "through": "2026-10-12T09:59:00.000Z"
      },
      "used": null, "remaining": null, "allowance": null,
      "rate_limit_reached": null
    }]
  }]
}
```

- Check `schema_version` and `status` first. Only `ready` with a `fresh` reading
  supports a current figure. `initializing`, `updating` and `error` can carry incomplete
  or older data. All timestamps are UTC. `as_of` is request time, `generated_at` is
  publication time or null, and `measured_at` belongs to the provider observation.
- One row represents one subscription in the shared current registry. Multiple
  profiles can use the same allowance. Compare `account_ref` only within a server
  run. Never merge by plan or provider. `profiles` lists unambiguous matches in
  the last local discovery scan for Codex Main, MR, PAT, Claude, Gemini and Grok.
  An empty list means no confirmed label. Conflicting declarations suppress readings
  and labels. These bindings cannot assign historical usage.
- The account plan is the one recognized public plan at the newest fresh observation,
  otherwise null. Each counter keeps its own observed plan. Report `clock_warning`
  and `last_error_at` when present. An empty `limits` means no available measurement.
  At most 32 counters are returned per account. Check `limits_truncated`.
- Keep counters separate by kind, group, scope and duration. For Codex use group
  `codex` for the main meter. For Claude use `weekly_all` for the whole week.
  A scoped meter such as Fable is separate. Unknown text is masked as `unknown`.
  Duration uses reported minutes or the shared nominal duration for the counter
  kind. 300 means five hours, 10080 a week and 43200 exactly 30 days. A monthly
  billing period can vary. Never infer a duration from a primary or secondary slot.
- Percentages use a 0–100 scale. Absolute figures are provider units when supplied.
  Token counts and estimated API costs are outside this contract. Null means
  unknown. Never infer zero, a reset time or available capacity from missing data.
- `stale` retains last-known values after 15 minutes (90 for Gemini). `expired`
  starts at the reported reset. `expired`, `conflict`, `clock-skew` and `unknown`
  suppress usage, allowance and limit-hit values. A reset does not prove a new quota.

## Shared accounts

Each value is in percentage points of the **full allowance** for that counter.
The example has 18 points used, including an estimated 12 on this computer and
6 elsewhere, with 82 remaining. Other usage can include your own work on another
computer. The estimate cannot identify people. Never add the two estimates to
`used_percent` or combine windows.

The provider meter supplies usage and remaining capacity. For accounts marked
partial in Settings, the same estimator as the dashboard compares priced local
traffic across profiles with the configured reference. The account, plan,
counter, window length, reset and used percentage must match the published
sample. The shared reset tolerance is two minutes. Both observations must be
fresh in the same open window. `share.through` is the sample time and can differ
from `measured_at`. Only `share.status = estimated` supports a split.

When `share.status = unavailable`, both estimates are null. Retain the meter's
own freshness rules. For example, if the estimate exceeds an 18% reading, report
18% used and 82% remaining with an unknown split. Never clamp the estimate.

| Selected `share.reason` values | Interpretation |
|---|---|
| `not_configured`, `missing_reference`, `reference_mismatch` | No rule, no usable reference or a different plan or allowance regime |
| `estimate_exceeds_reading` | The estimate cannot fit inside the reading, even if the difference might be rounding |
| `no_priced_traffic`, `incomplete_pricing`, `partial_window` | No priced local usage, incomplete valuation or an unknown starting share |
| `unsupported_counter`, `missing_counter`, `plan_mismatch`, `window_mismatch`, `reading_mismatch` | No unique comparable published sample |
| `stale`, `expired`, `stale_sample`, `snapshot_not_ready` | A reading, paired sample or publication is no longer current |
| `local_history_disabled`, `shares_unavailable` | Local history access is off or the optional share data could not be read |

Unknown reasons also mean unavailable. Do not edit access, references or account
settings to fill a missing value. The endpoint omits reference identities,
machine names, traffic amounts and costs.

## Read path

The same transaction as `/api/bootstrap` reads the published projection and indexed
subjects with the per-account limit of `/api/subscriptions/:id/current`. The usual
background writer publishes changes. A configuration mismatch withholds measurements
until publication. A restart changes anonymous references. Reads require no new
storage, cache warm-up, credential scan, network call, history calculation or queued job.
The share reader uses the same database snapshot and published capacity cycles
as the dashboard, with the current local rules read once per request.

Run `bun test ./src/server/current/agent-limits.test.ts` for the loopback HTTP check,
access controls, freshness cases and indexed read timings on synthetic data.
For a smoke check against the actual projection writer, run
`bun test ./src/server/current/integration.test.ts -t "agent limits loopback"`.
It uses an in-memory database, a temporary loopback port and the application router.
Two identical reads must preserve both window values without writes or refreshes.

## Activation and rollback

1. Before an approved maintenance window, record the installed revision and
   keep its application files available. Check the reviewed diff against the
   deployment base. This endpoint needs no migration, UI build, permission change
   or data copy. Resolve any unrelated version or schema differences separately.
2. Only after owner approval, include the reviewed change in the normal application
   release. Use the existing installation and restart its server once through the
   usual launcher. Never start a second writer on the installation database.
3. From the same computer check the GET above, the schema version, loopback binding,
   expected labels and at least one measurement against the dashboard at the same
   timestamp. A missing or stale observation must remain visibly unavailable as a
   current figure. Stop on a permission denial. Only then use an authorized Dot
   tool such as a locally registered, argument-free `get_tokenatlas_limits`.
4. If the check fails, stop using the tool. During the approved window restore the
   previous application files and restart through the same launcher. Check the
   dashboard and confirm that the v1 GET is absent on a pre-v1 build. Keep the
   database, archive, settings and consent records untouched.
