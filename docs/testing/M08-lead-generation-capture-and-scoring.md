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
   - **Landing pages** (Landing pages & pop-ups app): Lotus Home **"Diwali gift guide"** — published, **version 2** live (version 1 kept), English, with the Diwali form, 14 days of views and answers; default address http://localhost:3200/p/lotus-home/diwali-gift-guide and the verified domain **diwali.lotus-home.example** (mock certificate). Desert Bloom **"عروض رمضان"** — an Arabic **draft**. Lotus Home pop-up **"Diwali exit offer"** — on, exit intent, once a day, at most 3 times, A/B (A = the form, B = a button), 10 days of results.
   - **Ad lead forms and missed calls** (Settings › Ad lead forms): Lotus Home **"Lotus Home Facebook page"** — a **Meta Lead Ads** connection on the **mock** platform, linked to the Diwali offer campaign, with two leads from the "Diwali home makeover enquiry" form (**Neha Joshi** ticked the email consent question; **Rohit Patil** did not) and one refused delivery (bad signature) in its log. A **click-to-WhatsApp** lead from the "Diwali sofa sale: chat with us" ad (+91 98765 00043). The missed-call number **+91 80000 00123** ("Lotus Home showroom line", mock provider, callback SMS) with one missed-call lead (+91 98765 00044).
   - **Lead sites, costs and qualifying questions** (M08-07, M08-10): Lotus Home **"Lotus Home on IndiaMART"** (forwarded email, address `lotus-home+indiamart-5eed0001@leads.whin-mkt.example`) with 2 leads — **Anil Kumar** (+91 98765 00111, Teak Wood Sofa Set, **Won, INR 72,000**) and **Leela Rajwade** (+91 98765 00112, Dining Table 6 Seater, New) — and one parse error in its log; a typed cost **INR 15,000** for IndiaMART this month ("IndiaMART Leader subscription (monthly share)"); Lotus Home's **WhatsApp qualifying questions** are on (budget as choices, city as text, when as choices). Desert Bloom **"Desert Bloom on Bayut"** with 1 lead **Omar Haddad** (+971 50 000 0131, 2 BR apartment, Dubai Marina, consent stated by the site, **Won, AED 9,500**).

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

## M08-02 · Landing page builder

A brand's own domain cannot be opened on this Mac without a DNS change; to see a page "on its domain", run in Terminal `curl -H "Host: diwali.lotus-home.example" http://localhost:3200/` (it prints the page), or start a browser with a host mapping (developers). Certificates come from a mock issuer; nothing contacts a real DNS server or certificate authority.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, menu → **Landing pages & pop-ups**. | Tabs **Pages · Pop-ups · Domains · Site script**. "Diwali gift guide": Lotus Home · English, **Published**, live version 2, views, form answers and conversion % (last 30 days), its address `/p/lotus-home/diwali-gift-guide`. | | |
| 2 | Open it. | Builder: blocks on the left (hero, countdown, features, columns, form, testimonial, questions), **Preview** on the right; switch **Computer / Phone**: the preview narrows to a phone. The form shows as a box in the preview. Header: Published · Version 2 live. | | |
| 3 | Change the hero heading to `Diwali gift guide 2026` → **Save draft**. In a private window open http://localhost:3200/p/lotus-home/diwali-gift-guide. | "Draft saved". The public page still shows the old heading (the draft is not live). | | |
| 4 | Hero **Button link** = `javascript:alert(1)` → **Publish**. | Refused; the list names "Block 1 · Hero" and the link problem. Set it back to `#form`. | | |
| 5 | **Publish**. Reload the public page. | "Version 3 is live." The new heading; the brand kit's logo, colours and footer with the **privacy notice link**; the form works inside the page; the countdown ticks. At 390 px wide everything fits without sideways scrolling. | | |
| 6 | In the private window, send the form (name, new email, budget). As Priya, open **Leads**. | A new lead with source **Landing page**, titled "Diwali gift guide · Diwali gift enquiry". The contact's timeline has a **page visit**. The page's **Results** tab counts one more form answer. | | |
| 7 | **Versions** tab: **View** version 1, then **Restore** version 1. | View shows version 1 as published. Restore asks first, then "Version 4 is live" — the list shows version 4 "restored from version 1", marked Live; the public page shows version 1's content. | | |
| 8 | **Unpublish** (asks first). Reload the public page. Then **Publish** again. | "Page not available" (in the browser's language). Versions stay. Publishing brings it back. | | |
| 9 | **Settings** tab: change the page address to `Bad Address!` → Save draft; then to `diwali-gifts`. Fill the search title and description, choose a **sharing picture**, Publish. | The bad address is refused (small letters, numbers and dashes). The new address works at `/p/lotus-home/diwali-gifts`; the old one says not available. The page source has the title, description and a picture address starting `/api/v1/public/assets/pa_`. Put the address back to `diwali-gift-guide` and publish. | | |
| 10 | **New page** (Lotus Kids, name `Summer camp`, language Hindi, template **Event**, its form if any). | The builder opens with the event blocks in Hindi; status Draft; nothing public until published. | | |
| 11 | **Domains** tab. | `diwali.lotus-home.example`: **Verified**, **Secure (HTTPS)** (mock issuer, valid ~90 days), home page "Diwali gift guide", both records found. | | |
| 12 | **Add domain**: Lotus Kids, `offers.lotus-kids.example`. | Two records to add (CNAME → `pages.whin-mkt.example`, TXT `_whin-verify.offers.lotus-kids.example`) each with **Copy**; status **Waiting for records**. **Check now**: "The records are not there yet". | | |
| 13 | **Add to test DNS**, then **Check now**. | Both records **Found**, the domain **Verified**, the certificate **Secure (HTTPS)**. Choose a home page; then **Remove domain** (asks first). | | |
| 14 | Add `diwali.lotus-home.example` again (any brand), and as Layla add it to Desert Bloom. | "This domain is already connected." both times (one owner per domain). | | |
| 15 | Terminal: `curl -s -H "Host: diwali.lotus-home.example" http://localhost:3200/ \| head -5` and `curl -s -o /dev/null -w "%{http_code}" -H "Host: diwali.lotus-home.example" http://localhost:3200/sign-in`. | The first prints the Diwali page (`<html lang="en" dir="ltr">`); the second prints **404** — the app itself is never served on a brand's domain. | | |
| 16 | Roles: Rohan (Viewer), Sam (Agency), Layla. | Rohan sees pages, domains and results read only (no Save, Publish, Add domain, Check now). Sam sees only Lotus Home pages and domains. Layla sees only Desert Bloom; opening a Lotus page's address `/pages/<id>` says not found. | | |
| 17 | As Layla, open **"عروض رمضان"**. App in Arabic; also try 390 px wide. | Right to left, the preview page right to left (`dir="rtl"`), Arabic texts typed right to left; Settings, Versions ("Not published yet") and Results translated. | | |
| 18 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- pages` | Block, renderer, versions, domains and pop-up API tests pass. | | |

## M08-03 · Pop-ups

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Landing pages & pop-ups → Pop-ups**. | "Diwali exit offer": Lotus Home, **On**, "When leaving (computers)", A/B running, shown / form answers / conversion. | | |
| 2 | Open it. **Content** tab. | A/B test ticked, split 50 %; **Version A / B** switch: A has the Diwali form, B a button; the preview shows the chosen version as a pop-up. Only text, picture, button, form and countdown blocks can be added. | | |
| 3 | **When and where** tab. | Trigger "When leaving (computers)"; page rules; **Show: Once a day**, **at most 3** per visitor, stop after an answer; dates; position; **Site script** line with Copy. | | |
| 4 | Change the split to `5` → Save. Then set Ends before Starts → Save. | Both refused with plain messages (10–90; the end must be after the start). Put them back. | | |
| 5 | Private window: open the Diwali page (http://localhost:3200/p/lotus-home/diwali-gift-guide), move the mouse up and out of the window at the top. | The pop-up opens (A or B), with a close button; **Esc** closes it. Reload and leave again: it does not show again today (once a day). In a new private window it shows again. | | |
| 6 | In the pop-up's version A, send the form. | Thank you shown; Priya's **Leads** shows the lead (its consent proof names the pop-up); the pop-up's **Results** count one more answer for A; it stops showing for this browser. | | |
| 7 | **Results** tab → **Pick as winner** for B. | "Version B is the winner and is now shown to everyone"; the A/B box is locked; the list shows "Winner: B". **Run the test again** clears it. | | |
| 8 | Make a **New pop-up** (Lotus Home, English): trigger **After scrolling** 40 %, page rule **Show on · contains · `/p/lotus-home`**, **Turn on**. Open the Diwali page in a new private window and scroll. | It shows after scrolling 40 %. Add an **Exclude · contains · `diwali`** rule → Save: it no longer shows on the Diwali page (exclude wins). **Archive** it at the end. | | |
| 9 | **Site script** tab. | One `<script src=".../t/st_lotushome_site_0001.js" async>` line per brand, with Copy; explains: no cookies, no visitor ID, Do Not Track respected, page views only after analytics consent (India pack), and the `whin('consent', true)` call. | | |
| 10 | Developer check (optional): in the browser's developer tools on the Diwali page, look at **Application → Cookies** and **Network**. | No cookies set by the script; only requests to this app (no other site). Local storage `whin_pu_st_lotushome_site_0001` holds only times shown, the version and answered yes/no. | | |
| 11 | Roles and languages: Rohan (Viewer) opens the pop-up; Arabic and Hindi at 390 px. | Rohan: read only (no Save, Turn on, Pick as winner). Arabic right to left; nothing sideways-scrolls at 390 px. | | |

## M08-06 · Ad lead forms synced in real time (Meta, Google, LinkedIn)

Nothing here contacts Meta, Google or LinkedIn: **mock** connections simulate the platform on this computer with each platform's real signature scheme. Live connections check real signatures but never call the platform (reading a lead and the backfill answer "live calls are off").

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya open **Settings → Ad lead forms**. | Two cards: **Ad lead form connections** with "Lotus Home Facebook page" (Meta ads · Lotus Home · 2 received · last lead …, chip **Error** in red with "Refused: the signature did not match"), and **Missed-call numbers**. | | |
| 2 | Press **Open** on the Facebook page connection. | **Status and health**: platform Meta ads, the Facebook page id, the webhook address, "App secret · Ends in …", leads received 2, last lead, last error with its time, errors in the last 24 hours, last backfill. **Latest deliveries and errors** lists 2 leads (New lead, linked) and 1 error. | | |
| 3 | Press **Send test lead**. | "Test lead received. It is in the lead inbox."; received goes up by 1, the chip turns **Healthy**, the log has a new "Lead · New lead · Test lead" line with "1" consent recorded. | | |
| 4 | Open **Leads**, filter source **Meta ads**. | The test lead is there (Sample Lead …, a fake `ad.lead.…@example.in`), source **Meta ads**, campaign **Diwali offer**, an owner and an SLA timer. Open it: an **Ad** card shows Meta ads, ad campaign "Diwali offer (120200000000001)", ad set, ad "Diwali decor carousel", lead form "Diwali home makeover enquiry (880000000000001)". The automatic reply shows Sent or why not. | | |
| 5 | From the lead open the contact → **Consent**. | **Email: given**, source "Ad lead form (Meta, Google, LinkedIn)", the proof names the form id and the words "Yes, Lotus Home may email me offers and updates.". **WhatsApp** is not given (the sample left that question unticked). | | |
| 6 | Back on the connection press **Send test lead (webhook lost)**. Check Leads. Then press **Poll now**. | After the first press: "…its webhook was lost…", no new lead yet. After **Poll now**: "1 new, 0 updated, N already here, 0 errors."; the new lead is in Leads; the log has a **Backfill** line. Poll again: 0 new (each lead once). | | |
| 7 | **Field mapping**: set **Phone** to `phone_number` (already) and **City** to *Not used*, tick **SMS** under the email consent question → **Preview**. | **Preview on a sample lead** shows the mapped fields (city now not filled; it goes to the message), and the consent question "Recorded · Email, SMS". Nothing is saved yet. | | |
| 8 | Set **Email** and **Phone** and **WhatsApp** all to *Not used* → **Save mapping**. Then put Email back → Save. | First save is refused: "Some fields need attention" with the Email field marked. The second: "Saved.". | | |
| 9 | **Connect a lead form**: brand Lotus Home, platform **Google ads**, name `Google search forms`, connection **Mock** → Connect. | A box shows the **webhook address** and the **Webhook key once** (copy it into Google Ads › Lead form › Webhook). Afterwards only "Ends in …" shows. Repeat with **LinkedIn ads**: a **Client secret** is shown once; for **Meta ads** also a **Verify token**. | | |
| 10 | Open the Google connection → **Send test lead**. | A lead with source **Google ads**; its Ad card shows campaign, ad group (ad set), creative (ad) and form ids. | | |
| 11 | **Connect a lead form** with connection **Live** and no secret. Then type a long secret (`live-test-secret-0000000001`) → Connect, open it, press **Poll now**. | Without the secret: refused, the secret field marked. With it: no secret is shown back (it is the platform's own); there is no "Send test lead"; Poll now gives "… 1 errors" and the health shows "Live calls are off, so the lead could not be read from the platform". **Archive** it at the end (it disappears). | | |
| 12 | **Pause** the Facebook page connection, then (developer check) post a signed lead as the API test does. **Resume**. | Paused: chip **Paused**, test buttons off; a delivery is refused (409). After Resume, Poll now picks up anything the mock platform holds. | | |
| 13 | Roles: Rohan (Viewer) and Arjun (Marketer) open Settings → Ad lead forms and a connection; Sam (Agency) opens it too; Layla (Desert Bloom) opens the Lotus connection's address. | Rohan and Arjun: everything readable, no Connect / test / poll / save / pause (fields disabled, "Only Owners can change them"). Sam sees Lotus Home connections only. Layla: "not found". | | |
| 14 | Arabic and Hindi, at 1440 px and 390 px. | All words translated; Arabic right to left; the log becomes stacked rows at 390 px with no sideways scroll; ids and addresses stay left to right. | | |
| 15 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- ad-lead` | Signatures (Meta X-Hub-Signature-256 and handshake, Google key, LinkedIn X-LI-Signature and challenge), idempotency, consent, dedupe, backfill, live mode and roles pass. | | |

## M08-08 · Click-to-WhatsApp and missed-call leads

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya open **Leads**, filter source **Click-to-WhatsApp**. | The sample lead (+91 98765 00043) "Click-to-WhatsApp: Diwali sofa sale: chat with us", **Service replies only**, channel WhatsApp. Open it: the **Ad** card shows "Click-to-WhatsApp ad", the ad id, the headline "Diwali sofa sale: chat with us" and the ad address. | | |
| 2 | **Settings → Channels → WhatsApp** (Lotus Home, mock provider) → simulate an inbound message of type **Reply from an ad** (developer check: `POST /v1/messaging/channels/<Lotus Home id>/whatsapp/simulate` with `{"type":"ad_reply","phone":"+919876500099"}`, as an Owner). | A conversation opens in **Conversations**, and **Leads** has a new **Click-to-WhatsApp** lead for that number with the simulated ad (headline "Diwali sofa sale: chat with us") — even though Lotus Home's "WhatsApp leads" switch does not matter for ad replies. A second ad reply from the same number adds to the same open lead (no second lead). | | |
| 3 | **Settings → Ad lead forms → Missed-call numbers**. | "Lotus Home showroom line" **+918000000123**, Active, Mock provider, 1 call, what a missed call allows **Service reply only**, automatic callback **SMS**; the latest call shows a masked caller for Rohan (Viewer) and the full number for Priya, the lead ("New lead", linked) and the callback result ("Not sent (no template or channel)" — there is no SMS auto-reply template for Lotus Home yet). | | |
| 4 | Press **Send test missed call**. | "Test missed call received."; a new line with a fake +91 70000 … caller; **Leads** has a **Missed call** lead for that number (Service replies only, channel SMS) with an owner and an SLA timer; its automatic reply is Queued, then within a minute "Not sent (no template)" or, when an SMS service template is set in Settings → Lead pipeline → Instant auto-reply, Sent or **Blocked by the Compliance guard** with the reason (DND / quiet hours). | | |
| 5 | Set **Automatic callback message** to **Off**; send another test call. Set **What a missed call allows** to **Nothing**; send another. | Off: the new lead has no automatic reply. Nothing: the callback switch turns Off and cannot be changed; the new lead is "No basis" and nothing is ever sent. | | |
| 6 | Developer check: the same call id posted twice, and two calls from the same number (as the API test does). | The same call twice makes one line ("Already received"); a second call from the same number updates that person's open lead (no second lead or contact). A wrong signature is refused. | | |
| 7 | **Add a missed-call number**: Lotus Home, `Showroom 2`, number `080 0000 0124`, callback WhatsApp → Add. Add the same number again. | The number is stored as **+918000000124**; the webhook address and **signing secret are shown once**. The second add: "This number is already set up as a missed-call number." **Pause** it at the end. | | |
| 8 | Roles: Rohan (Viewer), Arjun (Marketer), Sam (Agency), Layla (Desert Bloom). | Rohan and Arjun read only, callers masked for Rohan. Sam sees Lotus Home's number only. Layla does not see it. | | |
| 9 | Arabic and Hindi at 390 px. | Translated, Arabic right to left, phone numbers left to right, the latest calls table stacked. | | |
| 10 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- missed-calls` | Missed calls, callbacks, masking, roles and click-to-WhatsApp pass. | | |
| 11 | **Qualifying questions** (M08-08 follow-up): **Settings → Ad lead forms**, card **WhatsApp qualifying questions**, brand Lotus Home. | Switched **On**, after leads from Click-to-WhatsApp and Missed call; 3 questions: budget (choices "Under ₹50,000", "₹50,000–1 lakh", "Above ₹1 lakh"), city (free text), when (choices). Rohan and Arjun see it read-only; Layla does not see Lotus Home. | | |
| 12 | As Priya add a 4th question (free text, fills **Company**) → **Save questions**. Try a choices question with only one choice, then 6 questions. | Saved ("Questions saved."), shown in the audit log as a change of the qualifying flow. One choice: refused with the field marked. The add button stops at 5. | | |
| 13 | Simulate a **Reply from an ad** for a new number (step 2's developer check, e.g. `+919876500098`). Wait up to a minute, then simulate replies `2`, then `Pune`, then `1`, then `Acme Traders` from the same number (`type: "reply"`). | The lead opens with the card **Qualifying questions**: question 1 sent through the mock provider (Conversations shows it, a service reply); after each answer the next question is sent; at the end "All answered", the lead's Budget shows "₹50,000–1 lakh", When "This week", the contact's city **Pune** and company **Acme Traders** (only filled because they were empty), and the score history has a new line. The timeline shows "Qualifying questions: started / question sent / answer received / all answered". | | |
| 14 | Answer a choices question with words that are not a choice (e.g. `not sure`), then again with `maybe`. Press **Send test missed call** (step 4) for a new caller. | The question is asked once more; the second time the words "maybe" are kept and the next question goes. The missed-call lead's qualifying card says **"Not sent: the 24-hour window is closed"** — a missed call alone never opens WhatsApp. | | |
| 15 | Arabic at 1440 px: open Anil Kumar's lead, then a lead whose name is only a phone number (e.g. the one from step 13 before the name was known). | The page title and breadcrumb show the number as **+91 98765 00098** with the "+" on the left, also in Arabic; numbers in the lead inbox and board read left to right. | | |

## M08-07 · Leads from directory and property sites

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya open **Settings → Lead sites**. | **Lotus Home on IndiaMART**: Healthy, Forwarded email, 2 received. Below, **Sites we can take leads from**: IndiaMART, JustDial, Sulekha, 99acres, MagicBricks, Housing.com (India), Bayut, Property Finder, Dubizzle (UAE) and Other, each **"To confirm with owner"**. Nothing on this page calls a real site. | | |
| 2 | Open **Lotus Home on IndiaMART**. | Health shows the forwarding address `lotus-home+indiamart-5eed0001@leads.whin-mkt.example`, the webhook address, the secret's last 4 characters, "Reply to the enquiry only", and the last error "The email could not be read as an enquiry". **Latest enquiries** lists the 2 enquiries (linked to their leads) and one error "The email could not be read as an enquiry". | | |
| 3 | In **Paste an email** press **Use the sample email**, then **Read it**. | "What the parser read": an enquiry number, a fake name, a `…@….example` email, a mobile starting +91 99110, city, listing "Teak …", need and budget; Messages allowed **Reply to the enquiry only** (the sample has no consent words). Nothing is saved yet. | | |
| 4 | Press **Save as lead**, then **Save as lead** again. | First: "New lead"; **Leads** has a lead with source **IndiaMART**, title "IndiaMART: <listing>", Service replies only; its page shows the **From a lead site** card (site, enquiry number, listing). Second: "Already here" — no second lead. | | |
| 5 | Change one line of the pasted text to `Consent: The buyer agreed to be contacted by WhatsApp and SMS about offers.` and a new `Enquiry ID`, then **Read it** and **Save as lead**. Then try `Consent: The buyer did not agree to offers.` | With the agreeing words: "Consent stated by the site: WhatsApp, SMS"; the contact's consent history shows a `lead_site` entry with those words as proof. With "did not": reply only, no consent recorded. | | |
| 6 | Press **Send test enquiry**. | "The test enquiry arrived as a lead."; a new line "Test" in the log; a new IndiaMART lead with a fake +91 99110 … number. | | |
| 7 | **Upload CSV**: a file with columns `Enquiry,Buyer,Mobile,City,Product` and 2 rows (fake numbers, e.g. +91 99110 12345). Map the columns, import. Upload it again. | "2 new…"; the mapping is saved ("Saved columns: …"). The second upload: "2 already here". | | |
| 8 | **Connect a site** → IndiaMART row **Connect**: brand Lotus Home, name suggested "Lotus Home on IndiaMART", method Signed webhook → Connect. | The forwarding address, webhook address and **signing secret are shown once**. **Pause** it: health "Paused"; a test enquiry is refused. **Archive** it at the end. | | |
| 9 | Roles: Rohan (Viewer), Arjun (Marketer), Sam (Agency), Layla. | Rohan and Arjun read only (no Connect, no Save as lead, no CSV; Rohan's paste preview masks name, email and phone). Sam sees Lotus Home's connection only. Layla sees **Desert Bloom on Bayut** (1 lead, Omar Haddad, consent stated) and not Lotus Home's; opening a Lotus Home connection address gives "not found". | | |
| 10 | Arabic and Hindi at 390 px. | Translated; Arabic right to left; addresses, enquiry numbers and phone numbers left to right; the log table stacked. | | |
| 11 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- site-lead` | Parsers, signed webhook, dedupe, consent, CSV, paste, roles pass. | | |

## M08-10 · Cost per lead and ROI by lead source

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya open **Leads → Cost per lead & ROI** (button at the top of the lead inbox). | Leads created in the last 90 days (the default range), grouped by **Lead source**, one table **Amounts in INR**: the **IndiaMART** row has 2 leads, 1 won, cost **15,000**, per lead **7,500**, revenue **72,000** and ROI **380.00%**; a Total row; a bar chart of cost and revenue per source. The note says revenue comes from Won amounts. | | |
| 2 | Change **Group by** to **Campaign**, then the brand, then the dates (e.g. only today). | The table reloads each time; leads with no campaign show under "No campaign"; actual campaign spend with no leads in range shows as "Campaign spend not linked to leads". With only today, IndiaMART's typed cost still counts (it belongs to this month). | | |
| 3 | **Costs typed per source → Add a cost**: IndiaMART, this month, `2500.50`, INR, note "Featured listing". Change it to `3000`, then **Remove** it. Try `-5`, `12.345` INR and currency `XYZ`. | Each change updates the table at once and is in **Settings → Audit log** (add, change, remove). Wrong amounts and currencies are refused with the field marked. | | |
| 4 | Open Leela Rajwade's lead (IndiaMART, New) → hand off / accept → **Won**: amount `45000`, currency INR. | The Won box asks for the amount (optional). The lead shows **Won amount INR 45,000** with **Change the amount**; the timeline "Won amount: INR 45,000". Back on the report: IndiaMART revenue 117,000, 2 won. | | |
| 5 | Mark another won lead without an amount. | The report says "1 won deals have no amount yet."; add it later from the lead's **Won amount** card. | | |
| 6 | **Export CSV** as Priya, then as Rohan (Viewer). | A CSV per currency with the same figures; a "Won deals" part. Rohan's file shows `•••` instead of names. A value starting with `=` is written as text (formula-safe). Both exports are in the audit log. | | |
| 7 | Roles: Rohan, Arjun, Sam, Layla. | Rohan reads and exports, cannot add costs. Arjun (Marketer, no budget editing) reads only. Sam sees Lotus Home only. Layla sees Desert Bloom only: **Amounts in AED**, Bayut, 1 won, revenue **9,500**, ROI "—" (no cost) — never added to INR. | | |
| 8 | WHIN-Finance linked (mock, **Settings → Integrations**): connect Finance, reload the report. Disconnect it again. | The note says revenue comes from WHIN-Finance's paid invoices; without a matching paid invoice revenue is 0. Disconnected, the Won amounts are used again. If Finance cannot be reached the report says so and uses the Won amounts. | | |
| 9 | Arabic and Hindi at 390 px. | Translated; the wide table scrolls sideways with its headings; amounts left to right. | | |
| 10 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- lead-roi` | Cohort, currencies, cost sharing, Finance revenue, export masking and roles pass. | | |
