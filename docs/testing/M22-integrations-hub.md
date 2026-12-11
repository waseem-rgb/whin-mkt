# M22 · Integrations hub — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. Every connector here uses its **practice (mock)** provider: nothing reaches a real system. Syncs run in the background job queue (`pnpm start:all` runs the worker loops); after **Sync now**, wait a few seconds and press **Refresh** on the sync history.

---

## M22-01 · Connector framework: connect, sync with retries, field mapping

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Settings → Connectors**. | Connectors grouped by CRM, Online store, Payments, Customer support, Analytics, Data warehouse, Team chat. Each tile shows its sign-in kind and what it brings in / sends. HubSpot says **Not connected**; connectors not built yet say **Coming soon** and have no button. The search box filters by name or category. | | |
| 1.2 | Click **Connect** on HubSpot. On its page keep **Practice (mock)** and press **Sign in with HubSpot**. | A practice sign-in page opens with a yellow note that no real provider is contacted. | | |
| 1.3 | Press **Allow**. | You come back to the HubSpot page: **Connected**, account "Lotus Retail (HubSpot mock)", key ends with 4 characters, sync every 60 minutes. A first sync appears in **Sync history** (refresh after a few seconds): **Done**, "contacts: 6 received · 4 new · 2 matched". | | |
| 1.4 | Open **Audience** and search for one of the new people (source HubSpot). Open their profile. | The timeline shows "created via HubSpot"; the Identity card lists `hubspot:…`. Two people who already existed show **Connector linked**. | | |
| 1.5 | Back on HubSpot press **Sync now** twice quickly, then **Refresh**. | Only one new run is added; it finishes **Done** with "nothing new". | | |
| 1.6 | In **Practice tools** press **Fail the next 2 tries (temporary)**, then **Sync now**. Refresh every half minute. | The run shows **Will try again** with "A temporary problem at the provider", tries go up, and after the third try it is **Done**. | | |
| 1.7 | Press **Refuse the key on the next try**, then **Sync now**, refresh. | The run is **Failed** after 1 try with "The provider refused the key or sign-in"; the status at the top is **Failed**. Press **Test**: it is **Connected** again. | | |
| 1.8 | In **Field mapping** set both `email` and `phone` to **Not used** and save. | An error says an email or phone must be mapped. | | |
| 1.9 | Set `jobtitle` to **City** while `city` is also **City**, save. | An error says each WHIN-MKT field can be filled by one field only. Set `city` to **Not used**, save: "Mapping saved". **Settings → Audit log** shows the mapping change with before and after. | | |
| 1.10 | Change **Sync automatically** to **Every 15 minutes**. | Saved; the audit log has a **schedule** entry. | | |
| 1.11 | Press **Add sample activity**. | A toast says the mock provider sent its webhook. Under **Webhooks** a `contact.creation` call shows **Applied** with "1 new". | | |
| 1.12 | Press **Make a new signing secret**. | The secret is shown once in a dialog; closing it, it is never shown again. | | |
| 1.13 | In a terminal: `curl -i -X POST http://localhost:4200/v1/public/connector-webhooks/<connection id from the webhook address> -H 'content-type: application/json' -d '[]'` | `401` with "webhook signature invalid"; nothing is added under Webhooks. | | |
| 1.14 | Pick **Live** and press **Sign in with HubSpot**. | An error says live sign-in is not set up on this server (no provider app); nothing changes. | | |
| 1.15 | Sign in as the Lotus **viewer** and open Settings → Connectors → HubSpot. | Everything is readable; no Connect, Sync, mapping save, practice or disconnect buttons. No key or token appears anywhere. | | |
| 1.16 | As the owner press **Disconnect** and confirm. | Status **Not connected**; key ending, schedule and webhook secret are gone; people already brought in stay. The audit log has a **delete** entry for the connector. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Connectors | | | | | | | | |
| A connector's page | | | | | | | | |
| Practice sign-in page | | | | | | | | |
