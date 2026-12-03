# M08 · Lead generation, capture and scoring — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. (A review copy uses its own ports: copy B is http://localhost:3220 with its API on :4220; copy C is http://localhost:3230 with its API on :4230.) Nothing in this module contacts a real CAPTCHA service: hCaptcha and Turnstile are only offered as "not available on this computer". All emails and numbers are fake samples.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026 (sign-in codes and the "confirm your choice" emails of forms).
3. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit. Use a private window for a visitor who is not signed in.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`):
   - **Lotus Home "Diwali gift enquiry"** form: live (version 1), English and Hindi, fields name, email, mobile, gift budget (choose one), a hidden "occasion" = `diwali-2026`, message; consent boxes **email** and **WhatsApp**; confirm by email (double opt-in); linked to the **Diwali offer** campaign. Public link http://localhost:3200/f/fm_lotushome_diwali_0001. Answers: Priya Shah (google / cpc, confirmed email + WhatsApp, Shah Interiors, Mumbai), Rahul Mehta (facebook, confirmed email), Anjali Rao (instagram, Hindi, **waiting for email confirmation**), Vikram Joshi (no consent), plus a few set aside as spam / duplicates.
   - **Desert Bloom "طلب زيارة المعرض"** (showroom visit) form: Arabic and English, proof of work on, http://localhost:3200/f/fm_desertbloom_visit_001; one answer from سلمى الحمادي.
   - **Lead scoring**: each company has a model "Lotus lead score" / Desert Bloom's with fit rules (lives in the country +10, has a company +5, metro city +5) and behaviour rules (sent a form +25, opened an email +3, clicked +8, WhatsApp reply +10, page visit +2) with caps and fading; **MQL threshold 50**. Priya Shah and Siddharth Rao have crossed it (MQL).

## M08-01 · Form builder

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open the app menu → **Forms**. | The list shows "Diwali gift enquiry" (Lotus Home, **Live**, version 1, answers 4 or more, leads, campaign Diwali offer, last answer). | | |
| 2 | Open it. | Builder with tabs **Build · Share · Answers**; header "Live · Lotus Home · Version 1 live". On the right, the **Preview** shows the form as visitors see it. Change "Editing texts in" to **Hindi**: labels and preview switch to Hindi. | | |
| 3 | Back in English, change the title to `Diwali gift enquiry 2026` → **Save draft**. | "Draft saved. The public form still shows the published version." The header says "Draft has changes". Open the public link in a private window: it still shows the old title. | | |
| 4 | **Publish**. | "Version 2 is live." Reload the public link: the new title. | | |
| 5 | Fields: **+ Phone**, then make its label empty and press **Publish**. | Publishing is refused with a list naming the field and "write this text" for each language (English and Hindi). Fill the label in both languages; set **Saves to contact** = WhatsApp number; Publish works. | | |
| 6 | Text field "Your name": set **Pattern** `(a+)+$` → Save draft. | Refused: the pattern could slow the server. Clear it. | | |
| 7 | **After sending → Go to a page**, address `http://lotushome.example/thanks` → Save draft. | Refused: must start with https://. With `https://lotushome.example/thanks` it saves. Switch back to **Show a message** before going on. | | |
| 8 | **Consent** card. | Email and WhatsApp ticked; under each the exact words from the India country pack ("Yes, Lotus Home may use my contact details …") and the **privacy notice link**. Tick **SMS marketing**: its wording appears. Untick it again. | | |
| 9 | **Spam protection**: CAPTCHA select. | hCaptcha and Turnstile are greyed out: "need a live connection, which is not available on this computer". Honeypot, start token, limits and duplicates are always on. | | |
| 10 | **Share** tab. | The hosted link `http://localhost:3200/f/fm_lotushome_diwali_0001`, a **Script** embed (`<div data-whin-form=…>` + `/f/embed.js`) and an **iframe** embed, each with **Copy**. | | |
| 11 | Private window (not signed in): open `http://localhost:3200/f/fm_lotushome_diwali_0001?utm_source=newsletter&utm_campaign=diwali-offer`. Wait 5 seconds, fill name `Meera Iyer`, email `meera.iyer@example.in`, mobile `09876500099`, budget, tick only **email**, **Send my enquiry**. | Both consent boxes start **unticked**. The thank-you message and "We have emailed you a link…". No sign-in needed. | | |
| 12 | Same window: send the form again at once with the same answers. Then try email `nope`. | Same answers within 10 minutes: shown as received but set aside as a duplicate (the Answers tab counts it under "Set aside"). Bad email: "Enter a valid email address" under the field. Add `?lang=hi` to the link: the form and its error messages are in Hindi. | | |
| 13 | As Priya, the form's **Answers** tab. | Meera's answer: source "newsletter", campaign **Diwali offer**, consent **Waiting for email confirmation · Email marketing**, a lead with a score; mobile saved as `+919876500099`. **Download CSV**: one row per answer (a cell starting with `=` is written as text). | | |
| 14 | Mailpit → "Confirm …" to `meera.iyer@example.in` → open the link → **Confirm**. | Opening the page changes nothing; **Confirm** says the choice is confirmed. Audience → Meera → Consent: **Email · Given**, source "Form, confirmed by email", with the exact words, form and version as proof. Answers tab: **Confirmed**. | | |
| 15 | Send the form again with Priya Shah's email `priya.shah@example.in` but a different name. | No new contact: Priya Shah keeps her name (never overwritten); her open lead is updated (one lead per contact and brand). | | |
| 16 | Roles: as Rohan (Viewer) open Forms and the Diwali form; as Arjun (Marketer) open it; as Sam (Agency) open Forms; as Layla open the link `/forms/<Lotus form id>`. | Rohan: read only (no Save / Publish), answers with names, emails and numbers **masked** and a note. Arjun: can edit and publish; the CSV shows personal details only to roles that may also export contacts (otherwise masked, with a note). Sam sees only Lotus Home forms. Layla: not found. Arabic (Layla, the Desert Bloom form): right to left, 390 px wide fits without sideways scrolling. | | |

## M08-04 · Lead scoring model

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Settings → Lead scoring**. | Model "Company model (all brands)": contacts with a score, MQL count (2 or more), last scored, who changed it last; name, **MQL threshold 50**; fit rules and behaviour rules with points, cap, window and fading. | | |
| 2 | Audience → **Priya Shah** (priya.shah@example.in). | A **Lead score** card: about 50–60, **Marketing-qualified**, "MQL at 50", what the score is made of (Lives in India +10, Has a company +5, Metro city +5, Sent a form …, Opened / Clicked an email …). **Score history**: each change with before → after, the reason (after new activity / points faded with time) and the rules that moved it; one entry **Became MQL**. | | |
| 3 | Audience → **Vikram Joshi**. | A lower score, **Not yet qualified**; his history shows "points faded with time" entries as his form gets older. | | |
| 4 | Lead scoring: change **Sent a form** points from 25 to 30 → **Save and rescore**. | "Saved. Everyone has been scored again." Vikram's history gets a new line "rules changed" with "Sent a form" before → after. The Audit log has the change (old and new rules). | | |
| 5 | Set the MQL threshold to `0` → Save. Then two people save at once (two tabs, change and save in both). | Threshold refused (1 to 1000). The second save is refused: the model changed since you opened it (reload). | | |
| 6 | **+ Add fit rule**: name `Gmail address`, detail Email domain, test "is", value `gmail.example`, points `-5` → Save. | Saved; contacts with that domain lose 5 points (a score never goes below 0). | | |
| 7 | Lower the threshold to `25` → Save. | Everyone at 25 or more becomes MQL once: their contact page shows **Became MQL**, a "lead MQL" entry in the timeline, and their open lead is marked MQL (a lead "Lotus lead score" is made for a contact without one). Raising it back does not take MQL away (it stays). | | |
| 8 | **Score everyone now**. | "N contacts scored: X changed, Y became MQL." Last scored updates. | | |
| 9 | **Suggest weights from won deals** (AI chip). | The Lead agent compares won and lost deals (sample won/lost leads): a chip with new points per rule (old → new), a confidence, and **Why?** ("true for 100% of won deals but 0% of lost ones"). Only counts per rule are sent to the AI. | | |
| 10 | **Change** → edit one number → **Use these points**; or **Accept**. Then **Undo** within 30 seconds. | The rules take the new points and everyone is scored again; Undo puts the old points back. Both are in the Audit log. | | |
| 11 | **Add a model for** Lotus Kids → **Add model**; on that model press **Suggest weights from won deals**. | A Lotus Kids model with the suggested starter rules. Lotus Kids has no won or lost deals: "There are not enough won and lost deals yet to suggest weights (at least 2 of each)." | | |
| 12 | Roles: Rohan (Viewer) and Arjun (Marketer) open Settings → Lead scoring; Rohan opens Priya Shah. | Both read the model only ("Only owners can change the scoring rules"), no Save, Score everyone or AI chip. Rohan's Viewer role cannot open contacts, so he sees no score card. | | |
| 13 | Arabic and Hindi, 390 px wide, dark mode. | All words translated, Arabic right to left; numbers and keys stay left to right; nothing scrolls sideways. | | |
| 14 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- leads` | Form rules, spam helpers, scoring rules and the forms / scoring API tests pass (fixed clocks). | | |

## M08-05 · MQL → SQL hand-off and the pipeline board

Sample data: Lotus Home leads in every column — Rahul (MQL), Priya Shah (SQL, in the WHIN-CRM test link, status **Accepted** sent back by the CRM), Karan (Rejected, "Budget too low"), Vikram (past his SLA, with an Inbox alert), Meera (from the website webhook), Sanjay (CSV upload, contacted). New leads from the webhook, Zapier, Make, CSV and WhatsApp go in turn to Arjun and Kavya; anything else to Arjun. SLA: 24 h, SQL 8 h, webhook 2 h.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open **Leads** (menu, under Automate) → **Pipeline board**. | Seven columns: New, MQL, SQL (with sales), Accepted, Won, Lost, Rejected, with a count each. Cards show name, score, brand · source, owner and the SLA timer; Priya Shah's card says "In WHIN-CRM"; Karan is under Rejected with his reason. | | |
| 2 | Filter the board by brand **Lotus Home**, then owner **Kavya Nair**, then source **Webhook**. | The cards change each time to match. | | |
| 3 | On Rahul's card press **Hand to sales** (or drag the card to SQL). | "Hand to sales done." Rahul moves to SQL (with sales); his SLA timer restarts at 8 hours for his owner. | | |
| 4 | On Rahul's card press **Reject**. Leave the reason empty, then type `Wrong city` and confirm. | The button stays off without a reason; with it Rahul moves to Rejected and shows "Reason: Wrong city". | | |
| 5 | Hand Meera to sales, then **Accept**, then **Mark won**. Try dragging a New lead straight to Won. | Meera goes SQL → Accepted → Won. The drag is refused ("A lead cannot move to that column from here"). | | |
| 6 | Open **Priya Shah** (click her name). | Her page shows **WHIN-CRM link**: CRM lead id, status **Accepted**, "WHIN-CRM decides accepted, rejected, won and lost for this lead". There are no Accept / Won / Lost buttons. The timeline has "WHIN-CRM status: Accepted". | | |
| 7 | Settings → Integrations → **WHIN-CRM**: mode Mock, any API key (e.g. `crm-good-key-5678`) → Save → **Test connection**. Back on her page, under "Test link", press **Won**. | The page reloads with the lead **Won**; the timeline has "WHIN-CRM status: Won" by WHIN-CRM. | | |
| 8 | Open **Vikram**. Then open the **Inbox** as Kavya (manager). | Vikram's SLA shows **Overdue by …** with a bell. Kavya's Inbox has one "Lead not contacted in time" request on behalf of his owner. | | |
| 9 | On Vikram's page press **Log contact** → Call, note `Called, visiting Saturday` → Save. | "Contact logged. The SLA timer has stopped." SLA shows **Contacted**; the timeline has the call with the note; the Inbox request is withdrawn. | | |
| 10 | On any lead change the **Owner** to Kavya. | "Owner changed."; the timeline has "Assigned to Kavya Nair"; the Audit log has the change. | | |
| 11 | On Meera's page press **Summarise with AI**. Switch the language to Arabic and press **Write a new summary**. | An AI chip "Interest and activity" with 2–4 sentences about what she asked for and did, and **Why?** explaining it was written from masked facts. In Arabic the summary is in Arabic. Asking again without changes answers at once (kept). | | |
| 12 | **Settings → Lead pipeline**: add a rule "UAE leads" for country `AE` → one person Kavya; set SQL hours to `4`; tick **Hand MQLs to sales automatically** with source Form → **Save**. | "Saved." Reload: the rule, hours and hand-off are kept. A form lead that reaches the MQL threshold now goes to SQL by itself (timeline "Handed to sales" by Lead agent). | | |
| 13 | Settings → Integrations: switch WHIN-CRM off (or test on a company without it), then hand a lead to sales and accept it. | Everything works on the built-in pipeline; the lead's page says "WHIN-CRM is not linked: the built-in pipeline is used." | | |
| 14 | Roles: Rohan (Viewer) opens Leads, the board and a lead; Sam (Agency) opens Leads; Layla (Desert Bloom) opens a Lotus lead's address. | Rohan reads only: names, emails and numbers are masked, no buttons or AI. Sam sees Lotus Home leads only. Layla gets "not found". | | |
| 15 | Arabic and Hindi, 390 px wide, dark mode, on the board and a lead. | All words translated, Arabic right to left; the board scrolls sideways inside its frame only. | | |

## M08-09 · One lead inbox with instant auto-reply

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya open **Leads**. | Counts: open, past their SLA, mine, unassigned. A list with lead, **Need · budget · urgency** (AI line with the AI mark, written in your language), status, SLA timer, owner, score, source, brand, campaign, received. | | |
| 2 | Use the filters: status **Open**, source **CSV upload**, owner **Me**; under **More filters** brand, SLA **Past the SLA**, score at least `20`, campaign, dates. **Clear filters**. | The list follows each filter; Clear brings everything back. | | |
| 3 | Tick two leads → New owner **Kavya Nair** → **Assign 2**. | "2 leads assigned."; both show Kavya as owner. | | |
| 4 | **Settings → Lead pipeline → Webhook, Zapier and Make sources → Add source**: brand Lotus Home, kind Webhook, name `Expo stand` → Create. | A box shows the **signing secret once**; afterwards only "Secret ends in …" shows, with the address to post to. | | |
| 5 | Press **Send a test lead** on it. | "Test lead received."; Leads has a new lead from Webhook with a fake .example address; it was given to Arjun or Kavya in turn and the timer shows 2 hours. | | |
| 6 | Add a **Zapier** source. | Both a secret and an **API key** are shown once. Developer check: a delivery without the API key or with the wrong signature is refused; the same Idempotency-Key twice makes one lead (see `docs/integrations/lead-webhook.md`). | | |
| 7 | Leads → **Upload CSV**: brand Lotus Home, a file with columns Name, Email, Mobile, Need, Budget, Consent basis (one row repeated, one with a bad email). Check the columns, leave "I hold proof" off → Import. | "N rows: X new leads, 1 updated, 1 not imported", and "Consent recorded for 0; … get service replies only". The bad row is listed. No automatic replies were sent. | | |
| 8 | Open the new webhook lead. | **Automatic reply**: Sent (or Blocked by the Compliance guard, with the reason), channel Email, template "Thanks for your enquiry (EN)". The timeline has "Automatic reply: Sent". Mailpit (:8026) has the reply when sent. | | |
| 9 | Settings → Lead pipeline → **Instant auto-reply**, brand Lotus Home: try choosing a promotional email template. | Promotional templates are not offered for email; service-reply-only bases offer only service templates. Saving a refused template shows why. | | |
| 10 | Tick **Lotus Home** under **WhatsApp leads** → Save. A new number then writes to Lotus Home on WhatsApp (developer check: a mock inbound message, as the API test does). | A lead from WhatsApp appears, **Service replies only**, with the message as what they asked for. | | |
| 11 | Roles: Rohan (Viewer) opens Leads. Arjun opens Settings → Lead pipeline. | Rohan: masked names and contacts, no Assign, Upload or AI line. Arjun reads the settings but cannot change them. | | |
| 12 | Arabic and Hindi, 390 px wide. | Filters, columns and the AI line translated; Arabic right to left. | | |
| 13 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- leads` | Pipeline rules and the lead inbox API tests pass (fixed clocks). | | |

