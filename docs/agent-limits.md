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
    "profiles": ["Codex Main"],
    "plan": "codex-pro-5x",
    "declaration_conflict": false,
    "clock_warning": false,
    "last_error_at": null,
    "limits_truncated": false,
    "limits": [{
      "kind": "primary", "group": "codex", "scope": null,
      "window_minutes": 10080, "plan": "codex-pro-5x",
      "measured_at": "2026-10-12T10:00:00.000Z",
      "resets_at": "2026-10-17T15:00:00.000Z", "freshness": "fresh",
      "used_percent": 28.5, "remaining_percent": 71.5,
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

## Read path

The same transaction as `/api/bootstrap` reads the published projection and indexed
subjects with the per-account limit of `/api/subscriptions/:id/current`. The usual
background writer publishes changes. A configuration mismatch withholds measurements
until publication. A restart changes anonymous references. Reads require no new
storage, cache warm-up, credential scan, network call, history calculation or queued job.

Run `bun test ./src/server/current/agent-limits.test.ts` for the loopback HTTP check,
access controls, freshness cases and indexed read timings on synthetic data.
