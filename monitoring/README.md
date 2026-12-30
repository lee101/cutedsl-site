# CuteDSL Production Monitor and Read-only Advisory

The primary monitor is a single systemd-timer-driven pipeline covering the
hydrated frontend, browser telemetry, the Go backend, inference readiness and
errors, and a real image generation/indexing canary.

## What it checks

- `check_frontend.mjs` opens the homepage at desktop and mobile sizes plus the
  gallery, docs, playground, search, account and trainer routes. It records
  `pageerror`, `console.error`, first-party request failures, 5xx responses,
  missing assets, empty hydration titles and the Next.js client-exception page.
- The existing `/api/frontend-error` JSONL stream is consumed incrementally.
- Public and local Go health plus GPU inference `/healthz` are checked.
- New `cutedsl.service` journal errors and structured inference 5xx JSONL rows
  are consumed and fingerprinted.
- Every six hours, an unlimited private canary identity makes one real Z-Image
  request through `https://cutedsl.cc/api/service`. The monitor requires the
  response to include a saved gallery row, downloads its image through the
  public origin, and queries `/api/images` until that exact ID is indexed.

Artifacts are written under ignored `monitoring/logs/`; offsets, cooldowns,
failure counters, handled fingerprints and the daily agent budget live under
ignored `monitoring/state/`.

## Incident gating

Only one `cutedsl_monitor.py` process can run at once. The systemd service is a
oneshot, so a timer tick cannot overlap a long check; an additional `flock`
also covers manual runs.

Noncritical signatures need two consecutive scans (gap <= 15 min) or three
occurrences within an hour. Panics, inference tracebacks/CUDA faults and
real-canary failures are immediately eligible. Health failures (including 5xx and
`starting`) are retried, use a stable per-endpoint fingerprint and need two
consecutive scans; Go health is skipped for one scan when `cutedsl.service` is
under 2 minutes old (never twice in a row, never in `--verify-only`). Journal
and inference-log noise is dropped: client disconnects, deadline/i/o timeouts,
DNS, 429/502/503/504, upstream, rate limit, shutdown, database starting. A single global repair
lock covers frontend, backend and inference incidents. Defaults:

- Advisor: `gemini-helium-high`, sandboxed plan mode
- Global cooldown: 1 hour
- Per-category cooldown: 3 hours
- Daily advisory cap: 4 (UTC); cooldowns can only be lengthened
- Advisor print timeout: 180 seconds; parent deadline: 210 seconds
- Monitor interval: 5 minutes
- Real image canary: 6 hours; failed-canary retry: 15 minutes
- Health checks: 3 attempts, 10s/20s backoff (`CUTEDSL_HEALTH_RETRY_SECONDS`)

The production host also installs `deploy/cutedsl-resolv.conf` as
`/etc/resolv.conf`, providing multiple independent resolvers instead of relying
on the intermittently failing DHCP-provided resolver alone.

## Advisory boundary

The existing timer can request one diagnosis plan for debounced, monitor-observed
incidents. Browser-submitted telemetry alone cannot dispatch. The advisory sees
only allowlisted categories and sources, counts and criticality (up to 12
indicators); it receives no URLs, page text, logs or raw evidence. The local
host policy at `/nvme0n1-disk/code/monitoring/REPAIR_POLICY.md` may add
restrictions but never extends the read-only role. Missing or oversized policy
files leave the strict built-in rules in place.

The monitor takes the host's nonblocking shared repair lock before reserving a
slot. An unavailable launcher or busy lock never triggers an alternate worker.
Reservation is persisted before the one synchronous `run_agent.py --oncall`
invocation of `agy --sandbox --mode plan`. No automatic edits, extra runs,
fallbacks, service changes, paid reproductions, or post-agent canary. A private
advisory file records untrusted suggestions for human review only. A handled
fingerprint means a plan was delivered, **not** that production is fixed.
Plan output is not an instruction stream. Use ordinary health checks and
the approved release pipeline independently.

The scanner uses up to three browser contexts in parallel and preserves route
order. The two homepage viewports start in different waves. Same-scan repeated
fingerprints count once for consecutive checks, while preserving occurrence
counts and critical flags. Lifecycle checks use one browser; Chromium media
discovery is disabled. Any local test listeners must bind only to 127.0.0.1.

## Manual inspection

Run checks without an advisory or a real image request:

```bash
python3 monitoring/cutedsl_monitor.py --verify-only --skip-synthetic
python3 monitoring/cutedsl_monitor.py --dry-run-agent --skip-synthetic
```

Inspection does not advance offsets, failure counters or budgets. Both modes
skip generation by default. An explicit `--force-synthetic` is a separate live
canary operation, not a test, and requires operator authorization. Treat
reports as private. Keep monitor credentials encrypted via the host's managed
secret mechanism; never supply them to a child process. Do not run provisioning
or production checks in unit tests.

The older cron and supervisor autofix scripts are retired no-ops; their
supervisor examples have autostart and autorestart disabled. Do not enable
additional workers. Unit or timer changes require separate operator review.
