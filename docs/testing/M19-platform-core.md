# M19 · Platform core — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200.
2. To open the platform admin pages, put your sign-in email in `PLATFORM_ADMIN_EMAILS` in `.env` (for example `viewer@lotusretail.test`) and restart. Sign in (password from `SEED_USER_PASSWORD`, code from the test mailbox http://localhost:8026), open http://localhost:3200/platform and set up an authenticator app the first time.
3. Locally everything runs in one process (`PROCESS_ROLE` not set = "all"): the API also does the background work.

---

## M19-01 · Background work in its own worker process

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | As a platform admin open **Platform admin › Background work**. | A list of background tasks (for example `email.dispatch`, `journeys.run`, `segments.queue`, `privacy.due-dates`) with how often each runs, last run, time taken, result, last error, runs / failed and state. | | |
| 1.2 | Wait one minute and reload. | The fast tasks (`email.dispatch`, `push.dispatch`, `journeys.run`, every 5 s) show a last run a few seconds ago, result **Worked** and a growing run count. | | |
| 1.3 | Look at `segments.build-new`. | It shows **Once after start** and is not marked Overdue after its single run. | | |
| 1.4 | Stop the app (`pnpm stop:all`). In `.env` set `PROCESS_ROLE=api`, start again, wait 1 minute, reload the page. | The tasks' last run times no longer move (the API alone does no background work). After 3 rounds (for 5-second tasks about 15 s) they show **Overdue** and the header shows "N overdue". | | |
| 1.5 | Keep the app running. In a second terminal run `pnpm --filter @whin-mkt/api worker`. Wait a minute and reload. | The worker prints "WHIN-MKT worker started (role worker)". The tasks run again: last run moves, **Overdue** goes away. | | |
| 1.6 | Start a second worker in a third terminal (same command). Reload after a minute. | Each task still runs one at a time: the run counts grow at the same pace as before, not twice as fast. The "last host" is one of the workers. | | |
| 1.7 | Press Ctrl+C in one worker terminal. | It stops within 30 seconds (it finishes the runs in progress first). The other worker keeps the tasks running. | | |
| 1.8 | Remove `PROCESS_ROLE` from `.env`, stop the workers and restart the app. | Everything runs in one process again; no task is Overdue after a minute. | | |
| 1.9 | Sign in as a company owner who is not a platform admin and open http://localhost:3200/platform/background. | "Not found". | | |
