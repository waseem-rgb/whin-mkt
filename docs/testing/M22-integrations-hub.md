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
| 1.17 | (Fix round 1) Connect **WooCommerce** with practice keys (store `https://shop.lotus.example`, keys `ck_mock_11111111` / `cs_mock_11111111`). Then connect again with store `https://other.lotus.example` and secret `cs_wrong_22222222`. Then once more with store `https://other.lotus.example` and good keys. | The second try is refused: "The new details were refused, so the connection keeps working with its current details." — still **Connected** with the first store and key ending. The third try saves the new store and key ending; nothing else on the connection changes (on Slack, the alert channel and boxes stay after connecting again). | | |
| 1.18 | (Fix round 1) A person erased in **Privacy** had email `x@…`; a connector record later names a known person (matched by phone) with that same email. Sync. | The known person's other empty fields may be filled, but the erased email is **not** put on them. (Covered by the API test `a connector never fills in an erased email`.) | | |

## M22-02 · CRM connectors: Salesforce, HubSpot, Zoho CRM two-way; WHIN-CRM live

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Open **Settings → Connectors**. | Salesforce, HubSpot and Zoho CRM are all offered (no **Coming soon**). | | |
| 2.2 | Open **Salesforce**, keep **Practice (mock)**, sign in and press **Allow**. | **Connected**. A box "How this CRM and WHIN-MKT share people" explains what comes in, what goes out and that consent never moves. | | |
| 2.3 | After a few seconds press **Refresh**. | The first run is **Done**: contacts 6 received; companies received (new or matched); deal stages "3 recorded"; "Contacts sent to the CRM: … sent". | | |
| 2.4 | Open **Audience → Accounts**. | The Salesforce companies with a work domain (e.g. `lotustraders.example.test`) are there, made by "Salesforce". Companies with no website are not made into accounts. | | |
| 2.5 | Open one of the three people with a deal (e.g. the first new Salesforce person). | The timeline shows **Deal moved to a new stage** via Salesforce with the stage and amount. | | |
| 2.6 | Edit any Audience contact (e.g. change the city), then on Salesforce press **Sync now** and refresh. | The new run shows "1 sent" for contacts sent to the CRM; deal stages and contacts show nothing new. A second **Sync now** sends nothing. | | |
| 2.7 | On Salesforce press **Add sample activity**. | Under **Webhooks** a `contact.created` call shows **Applied** with "1 new". | | |
| 2.8 | Open **Zoho CRM** and connect the same way. | Connected; its first run is **Done** like Salesforce's. | | |
| 2.9 | Open **Settings → Integrations → WHIN-CRM**, pick **Live**, enter a WHIN-CRM address and key you were given for testing, **Save**, **Test**, then **Sync now**. *(Only if a WHIN-CRM test system is available; otherwise skip and note "no test system".)* | Test says **Connected**; Sync now counts contacts, companies and deal stage changes read from WHIN-CRM. With a wrong key: "The key was refused" and nothing is read. | | |
| 2.10 | As the Lotus **viewer** open Salesforce. | Readable, no buttons that change anything. | | |

## M22-03 · Store connectors: Shopify, WooCommerce, Magento

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Open **Settings → Connectors → Shopify**. Type a shop address (e.g. `lotus-retail.myshopify.com`), keep **Practice (mock)**, sign in and **Allow**. | **Connected**. | | |
| 3.2 | After a few seconds press **Refresh**. | The first run is **Done**: customers 6 received; orders "5 received · 4 recorded · 1 skipped" (one was cancelled); refunds "1 recorded"; checkouts "2 recorded · 1 skipped" (one was finished). | | |
| 3.3 | Open the person who bought order **#1001** (Audience, filter source Shopify or open an existing contact whose email was reused). | The timeline shows **Purchase** #1001 "Linen shirt" with ₹2,499.00, and **Purchase refunded** #1001 with ₹500.00. | | |
| 3.4 | Open one of the two people with a left checkout. | The timeline shows **Left a checkout unfinished** via Shopify (no amount counted as revenue). | | |
| 3.5 | If a loyalty programme is on (Loyalty), check the #1001 buyer's points. | Points were earned for the purchase and partly taken back for the refund. | | |
| 3.6 | On Shopify press **Add sample activity**, then **Sync now** and **Refresh**. | Webhooks shows `orders/create` **Applied** "1 recorded". The new run shows orders "1 received · 1 already had" — the order is one purchase, not two. | | |
| 3.7 | Sign in as Desert Bloom's owner. Open **WooCommerce**, enter a store address, consumer key and consumer secret (any practice values of 8+ characters), **Connect**. | **Connected**; only the last 4 characters of the key are shown. The first run brings orders, a refund and left checkouts in the company's currency. | | |
| 3.8 | Open **Magento**, enter a store address and an access token, **Connect**; then **Add sample activity**. | Connected; its runs and webhook look like WooCommerce's. | | |

## M22-04 · Payment connectors: Razorpay, Stripe

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As the Lotus owner open **Settings → Connectors → Razorpay**. Enter a key id and a key secret (any practice values, the secret 8+ characters), keep **Practice (mock)**, **Connect**. | **Connected**; only the last 4 characters of the secret are shown. | | |
| 4.2 | After a few seconds press **Refresh**. | The first run is **Done**: payments "4 received · 3 recorded · 1 skipped" (one is still waiting to be captured); refunds "1 recorded". | | |
| 4.3 | Open the person of the ₹1,499.00 payment. | The timeline shows **Purchase** ₹1,499.00 via Razorpay and **Purchase refunded** ₹500.00. | | |
| 4.4 | Open the person of the second payment (it was for Shopify order **#1002**; connect Shopify first, M22-03). | The timeline shows **Payment received** for #1002 (no amount counted again): the order is still one purchase. | | |
| 4.5 | Open the person of the failed payment (the same person as the ₹1,499.00 payment). | **Payment failed** with a short reason ("payment_declined") and the method (UPI). No card, UPI id or bank detail appears anywhere. | | |
| 4.6 | Press **Add sample activity**, then **Sync now**, **Refresh**. | Webhooks: `payment.captured` **Applied** "1 recorded". The run shows payments "1 received · 1 already had". | | |
| 4.7 | As Desert Bloom's owner connect **Stripe** with a practice secret key. | Connected; the first run records amounts in the company's currency (cents turned into AED). A failed payment shows "insufficient_funds". | | |

## M22-05 · Support connectors: Zendesk, Freshdesk, Intercom; open tickets on the profile

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Open any Audience contact before connecting a help desk. | No "Open support tickets" card. | | |
| 5.2 | Open **Settings → Connectors → Zendesk**, type a subdomain (e.g. `lotusretail`), keep **Practice (mock)**, sign in and **Allow**. Refresh after a few seconds. | **Connected**; the first run shows tickets "6 received · 3 recorded · 3 not matched": tickets of people this company does not know are never turned into contacts. | | |
| 5.3 | Open the company's first contact (the oldest one with an email). | An **Open support tickets** card lists "Where is my order?" (Zendesk, **High**, **Open**) and "Tickets solved in the last 90 days: 1". The timeline shows **Opened a support ticket** and **Support ticket solved**. | | |
| 5.4 | Open the second-oldest contact with an email. | Its card lists one **Waiting** ticket. | | |
| 5.5 | On Zendesk press **Add sample activity**. | Webhooks: `zen:event-type:ticket.created` **Applied** "1 recorded"; the first contact's card now lists the new ticket. | | |
| 5.6 | Connect **Freshdesk** (domain and API key, practice values) and **Intercom** (practice sign-in). | Both connected; their tickets appear on the same contacts' cards with their names. | | |
| 5.7 | Sign in as the Lotus **viewer** and try the address /audience/<that contact id>. | The viewer cannot open people's records, so no tickets are shown to them. | | |

## M22-06 · Analytics connectors: GA4 and Segment

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Open **Settings → Connectors → Google Analytics 4**. Type a measurement id (`G-LOTUS1234`) and a property id (`345678901`), keep **Practice (mock)**, sign in and **Allow**. Refresh after a few seconds. | **Connected**. The first run shows daily "14 kept" and conversions "nothing new" (history is never sent). A **Google Analytics 4: last days** table shows 14 days of sessions, users, conversions and revenue. | | |
| 6.2 | Record a purchase for a contact who has **website analytics** consent given (Audience → contact → Timeline → add a purchase), and one for a contact without it. Then on GA4 press **Sync now** and refresh. | The run shows conversions "1 sent · 1 skipped". Nothing in the sent data is an email, phone or name (developers: `integrations.hub_mock_objects`, object `conversions`, holds a `client_id` like `1234567890.1234567890`). | | |
| 6.3 | Open **Segment** and press **Connect** (no values needed in practice). | **Connected**, with a webhook address and a box "Send Segment events here" that explains the Webhooks destination. | | |
| 6.4 | Press **Add sample activity**. | Webhooks shows a **batch** call **Applied** with "2 received" and kept / counted numbers. **Settings → Data sources** lists "Segment connector" (server) with today's events. | | |
| 6.5 | In a terminal send the Segment webhook with a wrong signature: `curl -i -X POST <webhook address> -H 'content-type: application/json' -H 'x-signature: 00' -d '{"type":"track","event":"x","messageId":"m1","anonymousId":"a"}'` | `401` "webhook signature invalid"; nothing is added. | | |

## M22-07 · Warehouse connectors: Snowflake, BigQuery, Databricks; reverse ETL; warehouse audiences

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.0 | (Once) In **Settings → Contact fields** add number fields `lifetime_value` (Lifetime value) and `churn_risk` (Churn risk). | Saved. | | |
| 7.1 | Open **Settings → Connectors → Snowflake**. Enter an account, a user and a private key (practice values), keep **Practice (mock)**, **Connect**. Refresh after a few seconds. | **Connected**; the first run shows "export: … sent" (people and timeline events). **Warehouse tables** lists `customer_traits` with 6 rows and its columns. | | |
| 7.2 | Under **Computed traits** press **Add model**. Name "Customer traits", leave the table on **Pick a table**, save. Then pick `customer_traits`, type filter column `churn_risk`, pick **greater than** and type value `high`, save. | There is no query box: a model is a table plus an optional filter. The first save says the table is needed; the second says the value must be a number for **greater than**. | | |
| 7.3 | Clear the filter column. Table `customer_traits`, find people by **Email**, column `email`, columns to fields `lifetime_value = custom:lifetime_value` and `churn_risk = custom:churn_risk` (one per line), **Every day**, save; then **Run now**. | A toast: "2 updated · 4 not matched" (four rows are not this company's people and are never created). The company's first contact shows Lifetime value and Churn risk 0.82. | | |
| 7.4 | Press **Run now** again. | "2 unchanged". **Settings → Audit log** shows the model's create and both runs. | | |
| 7.5 | Under **Warehouse audiences** press **Add audience**: name "Likely to churn", table `customer_traits`, only rows where `churn_risk` is **greater than** `0.5`, by **Email**, column `email`; save and **Run now**. | "1 matched · 2 not matched · 1 added". **Audience → Lists** has "Likely to churn" with 1 member. | | |
| 7.6 | Sign in as the Lotus **marketer** and open Snowflake. | Readable; no Add, Run now or Delete buttons. | | |
| 7.7 | As the owner connect **BigQuery** (project id and a service account JSON such as `{"type":"service_account"}`) and **Databricks** (host `https://…` and a token). A non-JSON service account is refused. | Both connected with their own warehouse tables. | | |

## M22-08 · Slack and Teams: alerts, linking, approvals from chat

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | As the Lotus owner open **Settings → Connectors → Slack**, keep **Practice (mock)**, **Connect** and approve the practice consent. | **Connected**. Below the connector details: **Alerts to a channel**, **Your chat account**, **Linked people** and **Practice workspace**. | | |
| 8.2 | Under **Alerts to a channel** type `#marketing approvals!` and **Save**. Then type `#marketing-approvals`, keep both boxes ticked, **Save**. | The first is refused under the field; the second saves with a toast. | | |
| 8.3 | Under **Your chat account** press **Make a link code**. | A line such as "In Slack, type `/whin link ABCD2345` · works once, until …" (10 minutes). | | |
| 8.4 | In **Practice workspace** keep chat user `U0PRACTICE`, type `/whin link` and the code, **Send as this chat user**. | A toast: "Linked. You are … in Lotus Retail." **Linked people** shows you with `U0PRACTICE`. Sending the same code again says the code is wrong or has expired. | | |
| 8.5 | Make something wait for approval (for example submit a campaign for approval as the marketer), then as the owner press **Send alerts now**. | "1 alerts sent." The practice workspace shows an **Approval** message "Waiting for approval: … (asked by …)" with **Approve** and **Reject**. Pressing **Send alerts now** again sends 0. | | |
| 8.6 | Change chat user to `U0NOBODY` and press **Approve** on that message. | Refused: "In the practice workspace you can type only as your own linked chat user, or as one nobody has linked." (A button needs your own link.) The request is still waiting in the **Inbox**. | | |
| 8.7 | Sign in as the **marketer** in another browser, open Slack, **Make a link code**; as the owner link it in the practice workspace as `U0MARKETER`. Then, still as the owner, press **Approve** as `U0MARKETER`, and type `/whin inbox` as `U0MARKETER`. | Linking an unlinked chat user works ("Linked. You are <marketer> …"). **Linked people** shows the marketer without a chat user id (only your own is shown). Approve and `/whin inbox` as `U0MARKETER` are refused with the same message: nobody can act as another linked person. The request is still waiting. | | |
| 8.8 | Back as `U0PRACTICE` (the owner) press **Approve**. | "Approved: …". In the **Inbox** the request is approved by the owner, with the comment "From Slack"; **Settings → Audit log** shows the approval by the owner and the chat links. | | |
| 8.9 | Connect **Microsoft Teams** the same way, set channel `Marketing`, link with `link <code>` as `29:practice`, then repeat 8.5 and press **Reject**. | "Rejected: …"; the request is rejected by the owner. | | |
| 8.10 | In **Linked people** press **Unlink** on your own link; as the viewer open Slack. | The link is gone (audited). The viewer sees the page but no Save, Send alerts now, practice workspace or Unlink on others' links. | | |
| 8.11 | Link yourself again as `U0PRACTICE` (8.3–8.4). Type `/whin inbox`, then `/whin help`, as `U0PRACTICE`. Compare with the count on the **Inbox** in the header. | "Waiting for your decision: N. Open the Inbox in WHIN-MKT to see them." with the same N as the Inbox header. Help mentions `/whin link` and `/whin inbox`. As `U0NOBODY`, `/whin inbox` answers "Link your account first …". | | |
| 8.12 | Make an unusual figure as in the M25 guide (**Ask your data → Alerts**, many leads yesterday, **Check yesterday now**). Back on Slack press **Send alerts now**, then again. | An **Insight** message: "Insight alert: Leads on <day>: <n>, usually <a> – <b> (higher than usual). Open Insights in WHIN-MKT." The second press sends 0. A money alert (spend, cost per lead) is posted without figures ("Unusual spend (INR) on …"). Untick **Insight alerts (unusual figures)**, save: new ones are no longer posted. | | |

## M22-09 · Public REST API v1 with scoped keys; read-only GraphQL

You need a terminal with `curl` for 9.4 to 9.9 (or any HTTP tool). `API` below is the API address shown on the reference page (on this machine `http://localhost:4200`).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 9.1 | As the Lotus owner open **Settings → API keys**. Sign in as the marketer in another browser and look for the page. | The owner sees the page with **Make a key** and **API reference**. The marketer has no **API keys** item, and the address shows "no access". | | |
| 9.2 | **Make a key**: name "Website", tick **Read contacts**, **Create and update contacts**, **Add purchases and events**, **Read segments and lists**, **Read campaigns**, 90 days, 120 a minute. | A window shows the key (`whapi_…`) once with **Copy key**. After closing, the list shows only its start (`whapi_xxxxxx…`), Active, 0 calls. | | |
| 9.3 | Make a second key "Reporting" with only **Read contacts**. Copy it too. | Listed as Active. | | |
| 9.4 | `curl API/v1/open/contacts?limit=2 -H "Authorization: Bearer <Website key>"` | JSON with 2 contacts and a `nextCursor`; calling again with `&cursor=<nextCursor>` gives the next two. Without the header: 401 `api_key_invalid`. | | |
| 9.5 | `curl -X PUT API/v1/open/contacts -H "Authorization: Bearer <Website key>" -H "Content-Type: application/json" -d '{"email":"api.test@example.test","firstName":"Api"}'` then the same with `"city":"Pune"`. | First answer 201 `created: true`; second 200 `created: false` with city Pune. The contact is in **Audience**; **Settings → Audit log** shows the create and the update by the owner, and "receive" entries on the key. | | |
| 9.6 | Same PUT with the **Reporting** key. | 403 `api_scope_missing`. | | |
| 9.7 | `curl -X POST API/v1/open/contacts/<id>/events -H "Authorization: Bearer <Website key>" -H "Content-Type: application/json" -d '{"type":"purchase","amount":{"amount":"1500.00","currency":"INR"}}'` | 201 with an id; the contact's timeline shows the purchase. | | |
| 9.8 | `curl -X POST API/v1/open/graphql -H "Authorization: Bearer <Website key>" -H "Content-Type: application/json" -d '{"query":"{ contacts(first: 2) { items { id email } } segments { name } }"}'`; then `{"query":"mutation { x }"}`; then open `API/v1/open/graphql/schema` in a browser. | The first gives `data` with 2 contacts and the segments; the second 400 `GRAPHQL_READ_ONLY`; the schema page lists `type Contact`, `type Segment`… | | |
| 9.9 | On **API keys** revoke "Reporting" and call 9.4 with it. | 401. The list shows it Revoked; the audit log has the revoke. | | |
| 9.10 | Open **API reference**. | The eight addresses with their scopes and the rules (401/403/429, the maker's role, GraphQL limits). | | |

## M22-10 · App marketplace and partner connector SDK

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 10.1 | As the Lotus owner open **Settings → Marketplace**. | Cards grouped by category (CRM, Online store, Payments, Customer support, Analytics, Data warehouse, Team chat, Productivity). Each card shows the publisher, where it handles data, what it reads and writes, and a status: **Installed** for connectors you connected, **Available** otherwise; **Sheet Bridge** shows **Coming soon**. | | |
| 10.2 | Type `shop` in **Search**, then choose the category **Analytics** with the search cleared. | Only Shopify; then GA4, Segment and Loyalty Lens. Search for `zzz`: "Nothing matches this search". | | |
| 10.3 | On an **Available** connector (for example Magento) press **Connect**. | Its connector page opens with the connect form. | | |
| 10.4 | On **Loyalty Lens** press **Install**. | A window lists "Read contacts" and "Read segments and lists" with a box each; **Install** stays disabled until both are ticked. | | |
| 10.5 | Tick both and **Install**. | A window shows the app's key once (`whapi_…`) with **Copy key**. The card now says **Installed**. **Settings → API keys** lists "Loyalty Lens (app)" with those two scopes. | | |
| 10.6 | (Optional, with curl) call `API/v1/open/segments` and `API/v1/open/campaigns` with that key. | Segments: 200. Campaigns: 403 (not a scope the app asked for). | | |
| 10.7 | On Loyalty Lens press **Uninstall** and confirm. | The card is **Available** again; on **API keys** its key is **Revoked**; **Settings → Audit log** shows the install, the key made, the key revoked and the uninstall. | | |
| 10.8 | Sign in as the **marketer** and open **Settings → Marketplace**. | The marketer can browse but sees no Install or Uninstall buttons. | | |
| 10.9 | (Developer) Read `docs/integrations/connector-sdk.md` and run `pnpm --filter @whin-mkt/connector-sdk test`. | The guide walks through defineConnector, pull, webhooks and the harness; the tests pass, including the example "Formbird" connector. | | |
| 10.10 | (Fix round 1) In **Settings → Data region** turn off providers outside the region, then install **Review Relay** (data in the EU). Turn it back on and install again. | First: refused, "This app handles data outside your company's data region …". Second: installed (then uninstall it). | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Connectors | | | | | | | | |
| A connector's page | | | | | | | | |
| CRM connector page (rules box) | | | | | | | | |
| Contact page: Open support tickets | | | | | | | | |
| GA4 page (daily table) and Segment guide | | | | | | | | |
| Warehouse page (tables, models, audiences, add form) | | | | | | | | |
| Slack / Teams panels (alerts, link code, linked people, practice workspace) | | | | | | | | |
| Settings → API keys (list, make sheet, shown-once window, revoke) and API reference | | | | | | | | |
| Settings → Marketplace (filters, cards, install consent window, key window, uninstall) | | | | | | | | |
| Practice sign-in page | | | | | | | | |
