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
| 1.4 | Stop the app (`pnpm stop:all`). In `.env` set `PROCESS_ROLE=api`, start again, wait 1 minute, reload the page. | The tasks' last run times no longer move (the API alone does no background work). After 3 rounds they show **Overdue** (fix round 1: a task that runs more often than once a minute shows Overdue only after 1 minute) and the header shows "N overdue". | | |
| 1.5 | Keep the app running. In a second terminal run `pnpm --filter @whin-mkt/api worker`. Wait a minute and reload. | The worker prints "WHIN-MKT worker started (role worker)". The tasks run again: last run moves, **Overdue** goes away. | | |
| 1.6 | Start a second worker in a third terminal (same command). Reload after a minute. | Each task still runs one at a time: the run counts grow at the same pace as before, not twice as fast. The "last host" is one of the workers. | | |
| 1.7 | Press Ctrl+C in one worker terminal. | It stops within 30 seconds (it finishes the runs in progress first). The other worker keeps the tasks running; on Background work no task stays "running" under the stopped worker (fix round 1: it gives its leases back as it stops). | | |
| 1.8 | Remove `PROCESS_ROLE` from `.env`, stop the workers and restart the app. | Everything runs in one process again; no task is Overdue after a minute. | | |
| 1.9 | Sign in as a company owner who is not a platform admin and open http://localhost:3200/platform/background. | "Not found". | | |

---

## M19-02 · Durable job queue

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As a platform admin open **Platform admin › Jobs**. | Two lists: **By type** and **Waiting, running and failed**. On a fresh site they say no jobs have been added and nothing is waiting. | | |
| 2.2 | In a terminal run `pnpm --filter @whin-mkt/api jobs:demo`. | It prints "Added 2 demo jobs…". | | |
| 2.3 | Wait 5 seconds and reload the Jobs page. | **By type** shows `platform.demo` with 1 **Done** and 1 **Waiting** (the failing one waits 30 seconds before its 2nd try). The waiting row shows tries "1 of 2" and the error "Demo job failed on purpose". | | |
| 2.4 | Wait a minute and reload. | The failing job is now **Failed** (red row), tries "2 of 2", the error kept. | | |
| 2.5 | On the failed row open **…** › **Try again**. | Toast "The job will run again shortly." It shows **Waiting** with tries "0 of 2", then fails again after its tries. | | |
| 2.6 | Run `jobs:demo` again, wait until the new failing job is **Failed**, then open **…** › **Cancel job** on it. | Toast "The job is cancelled." It leaves the list; **By type** counts it as **Cancelled**. | | |
| 2.7 | Open **Platform admin › Audit log**. | "Tried a failed job again" and "Cancelled a job" entries with your email and the job type. | | |
| 2.8 | Stop the app while a job is waiting for its retry, start it again, reload Jobs after a minute. | The job is still there and runs after the restart (nothing is lost). | | |
| 2.9 | As a company owner who is not a platform admin open http://localhost:3200/platform/jobs. | "Not found". | | |

---

## M19-03 · Event log and subscribers

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As a platform admin open **Platform admin › Background work** and scroll to **Event subscribers**. | `journeys` and `leads.scoring` are listed with the companies they follow, events delivered, "On time" and the last delivery. | | |
| 3.2 | In another window sign in as the Lotus Retail marketer, open **Contacts**, open any contact and change its city. Save. | Saved as usual. | | |
| 3.3 | Reload **Background work** after a few seconds. | **Events delivered** of both subscribers has gone up (the change was written to the event log and handed to each subscriber). | | |
| 3.4 | As the marketer open a published form's hosted page (Leads › Forms › a form › **Open hosted page**), fill it in with a new email and send it. Then open **Contacts**, find the new person. | The person's timeline shows the form. Within a few seconds their **lead score** is filled in (scoring reads the event log as well as the form). | | |
| 3.5 | Open **Journeys**, open a live journey that starts on "Form filled" for that form (or create one), fill the form again with another new email, wait 10 seconds and open the journey's report. | The new person has entered the journey. | | |
| 3.6 | (Erasure) As the owner open **Privacy › Requests**, make an erasure request for the test person from 3.4 and complete it. | The person shows as erased. Their events stay in the log by name and time only (a developer can check: `SELECT name, properties FROM eventlog.events WHERE contact_id = '<id>'` shows `{"erased": true}`). | | |
| 3.7 | (Retention) Open the country pack for India in **Settings › Country rules** (or `apps/api/src/modules/country-packs/packs/in.json`). | The privacy section shows the event log keeps actions for 730 days (working decision WD-236). | | |
| 3.8 | Sign in as the Desert Bloom owner and look at the same subscribers page (as a platform admin only). | Each company's events go only to that company's journeys and scoring: Desert Bloom's contacts never show Lotus Retail's events. | | |

---

## M19-04 · Fast cache for profiles and decisions

Locally Redis runs in Docker and `.env` has `REDIS_URL=redis://127.0.0.1:6381`.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Sign in as the Lotus Retail marketer, open **Contacts**, open a contact. Copy its id from the address bar. Open http://localhost:3200/api/v1/contacts/&lt;id&gt;/profile in the same browser. | A short summary: name, country, language, brands, tags, consent per purpose, lead score and last activity. | | |
| 4.2 | Reload the address several times. | The same answer each time (now read from the cache). | | |
| 4.3 | In the contact, change the name and save; reload the profile address at once. | The new name shows straight away (the change cleared the cached copy). | | |
| 4.4 | In the contact's **Consent** tab record "Email: given"; reload the profile address at once. | `consent.email` shows `given` straight away. | | |
| 4.5 | Sign in as the Desert Bloom owner and open the same profile address. | "Not found": one company never sees another company's cached answer. | | |
| 4.6 | Stop Redis (`docker compose stop redis`), reload the profile address, change the contact again and reload. | Everything still works with the same answers (read from the database); the API log notes once that the cache is not reachable. Start Redis again (`docker compose start redis`). | | |
| 4.7 | Remove `REDIS_URL` from `.env`, restart the app and repeat 4.1–4.4. | The same answers without any cache. Put the line back afterwards. | | |

---

## M19-05 · Worker processes in deployment

This story changes the live site's set-up files only; the checks below run on this Mac. (Running them
on the test server is part of the next deploy.)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Stop the app if it runs. In one terminal: `cd apps/api && pnpm build && PROCESS_ROLE=api node dist/main.js`. In another open http://localhost:4200/health/worker. | `503` and `"status":"stale"`: no worker runs, so the job loop has not started. http://localhost:4200/health still answers `ok` with `"worker":"stale"`. | | |
| 5.2 | In a second terminal: `cd apps/api && PROCESS_ROLE=worker WORKER_HEARTBEAT_FILE=/tmp/mkt-heartbeat node dist/worker.js`. Wait 10 seconds and reload /health/worker. | `200` and `"status":"ok"`, `"overdue":0`, `"jobsLastRunSecondsAgo"` 0 or 1. /health shows `"worker":"ok"`. The file `/tmp/mkt-heartbeat` exists and its time keeps moving (`ls -l /tmp/mkt-heartbeat` twice, 15 s apart). | | |
| 5.3 | Sign in as the platform admin at http://localhost:3200 (with the web app running) and open **Platform admin › Background work**. | Every loop shows a recent run on this Mac's name. | | |
| 5.4 | Stop the worker (Ctrl+C). Wait about 70 seconds and reload /health/worker. | `503` `"stale"` and `"jobsLastRunSecondsAgo"` above 60. The worker stopped cleanly (its log shows no error). | | |
| 5.5 | Start two workers (repeat the command of 5.2 in two terminals). Watch **Background work** for a minute. | Each loop keeps running once per interval (never twice at the same time); runs come from both workers. | | |
| 5.6 | Open `deploy/docker-compose.prod.yml`. | It has the services `redis`, `api` (`PROCESS_ROLE: api`), `worker` (`PROCESS_ROLE: worker`, a health check on the heartbeat file, 40 s to stop) and the rest as before. | | |
| 5.7 | Open `docs/deploy/RUNBOOK.md` sections 2 and 3. | Deploy: migrate once, start api and worker, wait for the worker's loops, `WHIN_WORKERS=2` for more workers. Roll back: API and worker both go back. | | |


---

## M19-06 · Load-test kit for the blueprint numbers

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | With Docker running: `pnpm --filter @whin-mkt/api build`, then `pnpm load:test --people 5000 --messages 5000 --samples 200 --events 50`. | It prints the database `whinmkt_load`, generates 2 companies × 5,000 people, then four lines `Pass … Messages … / Profile lookup p95 / Event-to-action p95 / Decision p95` with the numbers and targets (1,000,000 per hour, 50 ms, 5 s, 100 ms). Takes about a minute. | | |
| 6.2 | Open the report file named on the `report:` line (in `qa/load/reports/`). | The machine, the data size, a table of the four numbers with target and Pass/Fail, and the raw numbers. | | |
| 6.3 | Run it again. | A second report file; the people are not generated again ("generated" lines do not appear). | | |
| 6.4 | Check your normal app: sign in at http://localhost:3200 and open **Contacts**. | No "Load Test Co" data or "Person 1…" people anywhere: the kit only used its own database. | | |
| 6.5 | Try `NODE_ENV=production pnpm load:test`. | It stops at once: "NODE_ENV is production: the load test never runs there." | | |
| 6.6 | Try `DATABASE_URL=postgres://u:p@db.example.com/x DATABASE_APP_URL=postgres://u:p@db.example.com/x pnpm load:test`. | It stops at once: the database host is not this machine (use `--allow-test-server` only for a test server with generated data). | | |
| 6.7 | Open `qa/load/README.md`. | How to run it, the results on this Mac (all four Pass) and the server size the targets need. | | |
| 6.8 | Clean up: `docker compose exec postgres dropdb -U whinmkt whinmkt_load`. | The load database is gone; the app is unaffected. | | |

---

## M19-07 · Data region per company

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Sign in as the Lotus Retail owner, open **Settings › Data region**. | **Data region: India**. The list also shows UAE, European Union and United States marked "(coming soon)" and they cannot be picked. **Allow services outside our data region** is ticked. | | |
| 7.2 | Look at **Where each service handles your data**. | One row per email, WhatsApp and SMS service set up for each brand (as in Settings › Channels), with the brand, channel, service, where it handles data and **Allowed**. Test services say "Stays on our servers". A note says AI is run by WHINERP. | | |
| 7.3 | In **Settings › Channels**, set one brand's WhatsApp to **Meta WhatsApp Cloud** in live mode (any test keys), then come back to **Data region**. | That row says **United States** and **Allowed**. | | |
| 7.4 | Untick **Allow services outside our data region** and **Save**. | "Data region saved". The Meta row now shows **Refused**; test services stay **Allowed**. | | |
| 7.5 | Send a test WhatsApp from that brand (**Settings › Channels › WhatsApp › Send a test**). | It is not sent; the reason says the service handles data outside your data region. (With a backup provider set up that is allowed, the backup sends it.) | | |
| 7.6 | Open **Settings › Audit log** and filter on type **Data region**. | One entry: who changed it, when, "Allow services outside…" from on to off. | | |
| 7.7 | Tick it again and Save; remove the Meta test set-up from Channels. | Back to Allowed; a second audit entry. | | |
| 7.8 | Sign in as the Lotus Retail marketer and open **Settings › Data region**. | The same page, read only: no Save, the box cannot be changed. | | |
| 7.9 | Choose another language (AR, HI) and reload the page. | All texts are translated; Arabic reads right to left. | | |
| 7.10 | As the platform admin open **Platform admin › Companies**. | A **Data region** column shows **India** for every company; it can be sorted, and searching "India" finds them. A company's page shows its data region too. | | |

---

## Fix round 1 (review of 11 Dec 2026)

What changed in the steps above, and extra checks for the fixes.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| F1.1 | (Issue 1) With the app and one worker running (step 1.5), press Ctrl+C in the worker terminal while it is busy, then open **Platform admin › Background work** at once. | The worker stops within 30 seconds with no database errors in its terminal. No task stays "running" under the stopped worker; the API process (or another worker) runs them again within a few seconds, not after 10 minutes. | | |
| F1.2 | (Issue 2) With the worker running, reload **Background work** a few times over a minute while there is send work (for example a campaign sending). | The 1- and 2-second tasks (`eventlog.deliver`, `segments.queue`, `jobs.run`) never show **Overdue** while they are running; `/health/worker` stays `ok`. A 1-second task shows Overdue only when nothing has started it for a full minute. | | |
| F1.3 | (Issues 4, 12) On **Platform admin › Jobs**, press **Try again** on a failed job, then open **Platform admin › Audit log**. | The job is Waiting and the audit log has one "job.retry" entry for it (the change and its entry are saved together). |  | |
| F1.4 | (Issue 3) Step 4.4 now also: record "Email: withdrawn" for the contact and at once send it a test email from a campaign or journey step. | It is not sent (consent is read from the database for every send decision; it is not cached). The profile address shows `withdrawn` within a second. | | |
| F1.5 | (Issue 8) After step 7.4 (outside services off), set a brand's email to a live SendGrid set-up (any test keys) and press **Send a test email** in **Settings › Channels › Email**. | Not sent; the message says the email service handles data outside your data region. Switch outside services on again and remove the test set-up afterwards. | | |
| F1.6 | (Issue 10) Open **Platform admin › Background work** and look at the **Event subscribers** card. | A line **Oldest open database change** shows **None** or a few seconds, with a short note on why it matters. In a terminal run `docker compose exec postgres psql -U whinmkt -d whinmkt -c "BEGIN; SELECT pg_current_xact_id(); SELECT pg_sleep(90); ROLLBACK;"` and reload the page after a minute: it shows more than 60 s as a warning; after the command ends it goes back to None. Check it in AR and HI too. | | |
