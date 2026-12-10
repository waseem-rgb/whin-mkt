# M19 · Platform core — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-10 |
| Commit | 2ce28d1 |
| Hand-test guide | [docs/testing/M19-platform-core.md](../../docs/testing/M19-platform-core.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M19-01 | Background work in its own worker process | Done |
| M19-02 | Durable job queue | Done |
| M19-03 | Event log and subscribers | Done |
| M19-04 | Fast cache for profiles and decisions | Done |
| M19-05 | Worker processes in deployment | Done |
| M19-06 | Load-test kit for the blueprint numbers | Done |
| M19-07 | Data region per company | Done |

Copied into `docs/reviews/<Mxx>-review.md` by `pnpm module review <Mxx>`. Tick each line; write anything that fails in the Issues table.

## A. Requirements
- [ ] Every story's acceptance criteria met (check one by one against `tracker/stories.json`)
- [ ] Functional requirements for the module in `docs/REQUIREMENTS.md` §6 covered
- [ ] Nothing built that was not asked for (or it is recorded as a change)

## B. Flow and usability
- [ ] A new user can complete the module's main task without help, in Guided mode
- [ ] Autopilot and Expert modes behave as described
- [ ] Empty, loading and error states present (handbook §9)
- [ ] One primary action per page; steppers ≤ 4 steps; sentence case; no internal codes on screen

## C. Design handbook
- [ ] Tokens only (no raw colours, sizes, spacing)
- [ ] Light and dark correct
- [ ] English, Arabic (mirrored) and Hindi correct
- [ ] 1440, 834 and 390 widths correct; touch targets ≥ 40/44 px
- [ ] Amounts show currency; India uses lakh/crore grouping

## D. Compliance and data
- [ ] Country-pack rules used (IN and AE both tested)
- [ ] Consent respected wherever contacts are messaged or exported
- [ ] Permissions enforced in the API; approval limits work
- [ ] Audit log entries for create/update/delete/send, including agent actions

## E. AI
- [ ] Every AI suggestion uses the AI chip (confidence, reasons, accept/change/dismiss, undo)
- [ ] Agents act only through tools; limits enforced
- [ ] Output checked in EN/AR/HI

## F. Quality
- [ ] `pnpm test` passes; new logic has unit tests
- [ ] No errors in the browser console or server log during the hand test
- [ ] Accessibility: keyboard only works; focus visible; labels on fields
- [ ] Performance targets for the module met

## G. Hand test
- [ ] Hand-test guide complete for every story and run on localhost with `Result: Passed`

## Issues

| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | M19-01 | Major | Worker closes the DB pool (Database.onModuleDestroy) before BackgroundLoopsService waits for running loops; leases stay held 10 min after each deploy, loops stall, release.sh worker gate can fail; job 'done' update can fail and the job runs twice | a6d6ac7, 3775eba, ae370ce | Fixed |
| 2 | M19-05 | Major | /health/worker counts a busy fast loop (eventlog.deliver 1 s, segments.queue 2 s) as overdue after 3 intervals even while its lease is held; health flaps and the deploy gate can fail | a6d6ac7 | Fixed |
| 3 | M19-04 | Major | Cache fill races an invalidation: wrap() can SET an old consent value after clearContact deleted it, serving stale consent up to the 60 s TTL; a failed del only disables the cache for 5 s (latent: no send path uses forCompliance yet) | 549caec | Fixed |
| 4 | M19-02 | Minor | Jobs reclaimed after an expired lock ignore max_attempts; a job that kills the worker retries forever | ae370ce | Fixed |
| 5 | M19-02 | Minor | 20 jobs claimed with one 10-min lock and run in sequence; with 2+ workers the tail of a long batch can be reclaimed and run twice | ae370ce | Fixed |
| 6 | M19-02 | Minor | Idempotency key unique across all companies (should be per tenant); empty SELECT after cleanup throws | ae370ce | Fixed |
| 7 | M19-01 | Minor | Leases are not renewed during long runs; with 2 workers a run longer than its lease runs twice | a6d6ac7 | Fixed |
| 8 | M19-07 | Minor | Email channel Test send, ads audience uploads and push providers are not checked against the data region | 560098c | Fixed |
| 9 | M19-07 | Minor | AI region rule now uses data_region (india for all), moving UAE companies' AI processing to India; needs the advisor confirmation WD-237 asks for | 560098c | Recorded |
| 10 | M19-03 | Minor | Event delivery waits on the oldest open write transaction in the whole database; document it and show it on Background work | ebdeebc | Fixed |
| 11 | M19-05 | Minor | After a rollback to a pre-M19 release the event-log triggers keep writing with no retention loop; RUNBOOK note or purge on rollback | 65a20ed | Fixed |
| 12 | M19-02 | Minor | Platform retryJob/cancelJob update and audit entry are not in one transaction | ae370ce | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Fresh review, 11 Dec 2026 (reviewer who did not build M19)

Verdict: fix before deploying. Two major worker problems: graceful shutdown does not work, and the worker health gate is fragile. Together they can fail the release.sh gate during a normal deploy and stall loops for up to 10 minutes. Issue 3 is a latent compliance risk. The rest are minor or not yet reachable from a send path.

Method: read-only review of 6e382d6..2ce28d1 (code, migrations, deploy scripts, tracker criteria). Tests were not run, because another builder shared the database.

Checked and fine:
- RLS on eventlog.events and eventlog.cursors; the whinmkt_app grants and the only_erase trigger; the SECURITY DEFINER helpers return only ids and counts.
- Every cache key includes the company id; the profile endpoint re-checks brand access after a cache hit; NOTIFY fires on commit.
- Event-log cursors (xid8 plus snapshot xmin) are correct; subscribers retry per company; journeys capture is de-duplicated.
- Erasure and retention follow the country pack.
- Lease UPDATE is conditional; job claims use SKIP LOCKED and the database clock.
- release.sh migrates once, sets previous before go-live, rolls back to pre-M19 releases, and keeps images for rollback.
- The worker healthcheck uses the heartbeat file.
- The load kit refuses production and remote databases.
- The data region is enforced in the sending gate, SendsService.deliver and messaging, with failover; the PATCH is audited.
- UI uses whin-ui components and tokens; EN/AR/HI key counts match.
