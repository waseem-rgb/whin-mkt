# M18 · Lead engine — hand-testing guide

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
2. On localhost there is no Google key, so the finder runs in **practice mode**: the businesses are made up, the phone numbers are fake (+91 99999 …, +971 50 000 …) and the websites end in `.example`.
3. Sign in as the Lotus Retail marketer (`marketer@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).

---

## M18-01 · Business finder: Google Maps search

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Leads**. | The page header has **Find businesses** and **Prospects** buttons. | | |
| 1.2 | Click **Find businesses**. | The page shows a yellow **Practice mode** banner, the rule line ("Only businesses are found here…"), the two fields, **Search**, "Searches in the last 24 hours: 0 of 100" and an empty state. | | |
| 1.3 | Click **Search** with both fields empty. | Both fields show "required" messages. No search is counted. | | |
| 1.4 | Type `dental clinic` and `Dubai Marina`, click **Search**. | 20 businesses appear with type, address, phone, website and rating. "Results from Google Maps" is under the list. The count goes up by 1. | | |
| 1.5 | Click **Show more results**. | 8 more businesses are added under the first 20 (no repeats). The count goes up by 1 and the button goes away. | | |
| 1.6 | Tick 3 businesses. | A bar shows "3 selected", **Choose a brand**, **No campaign**, the owner (you) and **Save 3 as prospects**, which stays off until a brand is chosen. | | |
| 1.7 | Choose **Lotus Home**, click **Save 3 as prospects**. | Toast "3 saved as prospects." The 3 rows now show **Saved** and can't be ticked again. | | |
| 1.8 | Search the same words again, tick one saved and one new business, save. | Only the new one can be ticked; the toast says 1 saved. | | |
| 1.9 | Click **Prospects**. | The saved businesses are listed with status **New**, phone, address, website, rating, owner, brand and the date. The practice banner shows. | | |
| 1.10 | Filter by status **Contacted**. | No rows; clear the filter and they come back. | | |
| 1.11 | On one row open **…** › **Remove**, confirm. | Toast "Prospect removed."; the row goes. It can be saved again from the finder. | | |
| 1.12 | Sign in as the Viewer (`viewer@lotusretail.test`) and open **Leads › Find businesses**. | The page opens but **Search** is off. **Prospects** lists the businesses with no **Remove**. | | |
| 1.13 | Sign in as the Agency user. | Only their own brands can be chosen; prospects of other brands are not listed. | | |
| 1.14 | Sign in as the Desert Bloom owner and open **Prospects**. | None of Lotus Retail's prospects show (each company sees only its own). | | |
| 1.15 | Daily limit: set `BUSINESS_FINDER_DAILY_CAP=2` in `.env`, restart the API, run 3 searches. | The 3rd search is refused: "Your company has used all its searches…"; **Search** turns off. Set the value back afterwards. | | |
| 1.16 | Settings › Audit log. | "prospect" entries show for the save and the remove. | | |

## M18-02 · Prospects: one-to-one outreach and conversion to a lead

Before: have a few prospects saved (M18-01) and one **live** form for Lotus Home (Forms › publish one).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | **Leads › Prospects**, click a business. | Its page opens: Business (status, phone as a call link, website, rating, brand, the search it came from), **Calls**, **Invitation link**, and **Turn into a lead** at the top. | | |
| 2.2 | Look at **Calls** (Lotus Retail is in India). | A yellow "Check before you call" box names the **National Customer Preference Register (DND)**, and a tick box "I checked that this number is not on…". | | |
| 2.3 | Choose **Interested**, type a note, click **Log the call** without the tick. | Refused: "Confirm you checked that this number is not on the do-not-call register." Nothing is logged. | | |
| 2.4 | Tick the box, **Log the call**. | Toast "Call logged."; the call shows under the form with your name and time; the status becomes **Interested**. | | |
| 2.5 | Change **Owner** and type **Notes**, click **Save**. | "Saved."; the values stay after reloading. | | |
| 2.6 | **Invitation link**: choose the form, **Make the link**. | A link (…/f/…?via=pr_…) with **Copy**, and "The link is shown only now…". The invite is listed as "Not filled in yet". | | |
| 2.7 | Open the link in a private window and fill the form in with a new email. | The form thanks you. Back on the prospect (reload): status **Became a lead**, the invite says "Filled in on …", and **Open the lead** opens a lead with source **Business finder**. | | |
| 2.8 | Open another prospect, **Turn into a lead**. | A form: name, email, phone, language, and the consent words for Email, WhatsApp, SMS and Calls with the brand name in them. | | |
| 2.9 | Click **Make the lead** with nothing filled in. | First name is required; "Enter an email or a phone number for the person." | | |
| 2.10 | Fill in a name and email, tick **Email**, leave **How they agreed** empty, submit. | "How they agreed" is required. | | |
| 2.11 | Choose **On a phone call**, keep today's date, submit. | Toast "The lead was made." and the lead opens (source **Business finder**). The contact's consent history shows Email **given**, with the words and "Consent given by phone call on …". | | |
| 2.12 | Open a third prospect, log a call **Asked not to be contacted** (no tick needed). | Status **Do not contact**; a box says not to contact it again; the call, link and lead actions are gone. | | |
| 2.13 | As the Viewer, open a prospect. | Everything shows, but there are no Save, Log the call, Make the link or Turn into a lead actions. | | |
| 2.14 | Look for any way to message many prospects at once. | There is none (no bulk actions on Prospects). | | |

## M18-05 · Add a lead by hand

Where: **Menu › Automate › Leads**, the **Add lead** button at the top right.

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As the Marketer, open **Leads**. | An **Add lead** button is the first action at the top. | | |
| 5.2 | Click **Add lead**, then **Add lead** in the box with nothing filled in. | Brand and first name are required. | | |
| 5.3 | Choose **Lotus Kids**. | Under Email, WhatsApp, SMS and Calls the exact consent words show, with "Lotus Kids" in them. | | |
| 5.4 | Type a name and an email, tick nothing, submit. | "Without consent, what may we do?" is required. | | |
| 5.5 | Tick **Email**, leave **How they agreed** empty, submit. | "How they agreed" is required. | | |
| 5.6 | Choose **In person**, keep today, fill in Company, City, What they need, pick an Owner, submit. | Toast "Lead added." and the lead opens: source **Added by hand**, the owner you picked, what they need. The contact's consent history shows Email **given** with the words and "Consent given by in person on …". No automatic reply was sent. | | |
| 5.7 | Add the same email again with **Reply to their enquiry only**. | The same lead opens (no duplicate). | | |
| 5.8 | Add a new person with a phone only and **No marketing**. | A lead with no consent; it is not in any send. | | |
| 5.9 | As the Viewer, open **Leads**. | No **Add lead** button. | | |

## M18-03 · Source passports

Where: **Leads › Source passports** (button at the top of Leads).

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As the Owner, open **Leads**. | If a source brought leads in the last 90 days without a passport, a yellow box "Some lead sources have no passport" with a **Source passports** button. | | |
| 3.2 | Open **Source passports**. | A list of sources (e.g. Form, Added by hand, CSV upload) with **Missing** / **Complete** / **Review due**, leads and leads with consent in 90 days. Missing ones are at the top. A note says a passport never gives consent. | | |
| 3.3 | Click **Fill in** on **Form**, choose **Consent the person gives**, click **Save and mark reviewed** with nothing else. | Channels, the consent words and where the proof is kept are required. | | |
| 3.4 | Tick Email and WhatsApp, type the words and "Form answers in WHIN-MKT", pick an owner, save. | "Passport saved and marked reviewed."; the row shows **Complete**, the basis, the owner and today with your name. | | |
| 3.5 | Fill in **Added by hand** with **Reply to their enquiry only** and a proof place. | Saved without channels or words. | | |
| 3.6 | Once every busy source has a passport, open **Leads**. | The yellow box is gone. | | |
| 3.7 | As the Marketer or Viewer, open **Source passports**. | The list shows, but there is no **Fill in** / **Review**. | | |

## M18-04 · Proof needed: no proof means no marketing

Setup: a signed webhook lead source (Settings › Lead pipeline › Lead sources) and its practice sender, or a CSV file with a "Consent basis" column set to `consent`.

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Upload a lead CSV (Leads › Upload CSV) whose rows say `consent`, **without** ticking "I hold the proof", channels Email and SMS. | The leads are made. **Leads** shows a **Proof needed (n)** button. | | |
| 4.2 | Open **Proof needed**. | One row per lead: the person, source **CSV upload**, channels claimed Email, SMS, what was missing "The uploader's confirmation", when it came. A note says no proof means no marketing. | | |
| 4.3 | Open one of those leads. | It has no marketing consent (basis is not "Consent"). | | |
| 4.4 | Back in Proof needed, on one row choose **Add proof**, then **Record the consent** with nothing filled in. | How they agreed, the words and where the proof is are required. | | |
| 4.5 | If the CSV source has a passport with words, check the words box. | It is filled in from the passport. | | |
| 4.6 | Fill in How (In writing), a date, the words, "Signed sheet from the fair", tick Email only, submit. | "Proof added and consent recorded."; the row leaves the list. The contact's consent history shows Email **given** with your name, the reference and the words; the lead's basis is "Consent". | | |
| 4.7 | On another row choose **Dismiss** and confirm. | "Claim dismissed."; the lead stays with no marketing consent. Show › **Dismissed** lists it with your name and time. | | |
| 4.8 | Send a webhook lead with `consent: { basis: "consent", purposes: ["email"] }` and no `wording`. | It shows in Proof needed with "The words they agreed to" missing. | | |
| 4.9 | As the Viewer, open Leads › Proof needed (…/leads/proofs). | No access (it shows people's details). | | |

## M18-06 · Lead quality check: grade A–D with reasons

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | **Leads › Add lead**: a real-looking name, a gmail.com email, a valid mobile, what they need, "Reply to their enquiry only". Open the lead. | A **Lead quality** card: **A · Strong**, "Score 100 of 100" (or close), and a list: email domain can receive mail, phone valid, name looks real, no doubtful history, they said what they need. | | |
| 6.2 | Add another lead named **test** with an email at a made-up domain (e.g. someone@no-such-domain-xyz123.com) and no phone. | **D · Doubtful**: the email's domain cannot receive mail, no working email or phone, the name looks made up. | | |
| 6.3 | Add a lead with a throwaway email (e.g. x@mailinator.com) and no phone. | D: "The email is from a throwaway email service." | | |
| 6.4 | In **Leads**, look at the **Quality** column; open More filters › **Quality** › D. | Every lead shows its grade as a word and colour; the filter shows only D leads. | | |
| 6.5 | On a lead, click **Check again**. | "Quality checked again."; the time under the checks changes. | | |
| 6.6 | As the Viewer, open a lead. | The Quality card shows, without **Check again**. | | |
| 6.7 | Switch to Arabic and Hindi. | The grade words and reasons are translated; Arabic reads right to left. | | |

## M18-07 · Quality review queue and quality per source

Setup: a signed webhook lead source (or a lead CSV), so leads come in from an automatic source.

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Send a webhook lead named **test** with an email at a made-up domain and no phone. | Its lead page shows **D · Doubtful** and "Waiting for a person to check it. No automatic reply is sent until then." **Leads** shows **Lead quality (1 to check)**. | | |
| 7.2 | Open **Lead quality**. | "Waiting for a check" lists it: the person, D, why it is doubtful (each reason), source, when. Below, **Quality per source (last 90 days)**: leads, A, B, C, D, junk and junk share per source. | | |
| 7.3 | On the row, choose **Looks fine**. | "Marked fine…"; it leaves the list; on its page "Marked fine by …". If an automatic reply was due, it goes out within a minute. | | |
| 7.4 | Send another doubtful webhook lead; on its row choose **Junk** and confirm. | "Marked junk and closed."; the lead is **Lost** with the reason "Junk lead (quality check)" and gets no automatic reply; the source's Junk count goes up. | | |
| 7.5 | Send a webhook lead from the same email again. | It is graded D: "An earlier lead from this person was marked junk." | | |
| 7.6 | Add a doubtful lead by hand (Leads › Add lead, name "test"). | Graded D but not held (people typed it in). | | |
| 7.7 | As the Viewer, open Lead quality. | The lists show with names, emails and numbers masked; no Looks fine / Junk. | | |
| 7.8 | At 390 px wide. | Each card shows the person, grade, why, source and when. | | |

## M18-08 · Prospect phone check, tidy rows and smart Back

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Open Leads › Prospects. | Each row: the business name with its type and short area under it (for example "Cafe · Shivajinagar, Pune"); hover shows the full address. Phone is a call link with a check: Mobile, Landline, Mobile or landline, Doesn't look right or No phone. Website shows only the domain. Rating reads "★ 4.7 · 931 reviews". | | |
| 8.2 | Open a prospect, log a call "Interested". | Phone shows **Confirmed on a call**, with a line saying what it means. On the list, the row says Confirmed on a call. | | |
| 8.3 | On another prospect, log a call "Wrong number". | Phone shows **Wrong number**; the "From prospect to campaign" box says the number is wrong. | | |
| 8.4 | Read "From prospect to campaign" on a new prospect. | Four steps (call, ask, email and consent, campaigns); step 1 is marked Next. After conversion all four are Done. | | |
| 8.5 | Find businesses: search, look at the results. | Same tidy rows with phone checks. A business Google says is closed shows "Closed for good (Google)". | | |
| 8.6 | Search more than 100 times in a day on the test site. | No limit message; the counter reads "(no daily limit)". | | |
| 8.7 | Go Leads › Prospects › a prospect, then press **Back** at the top. | Back to the Prospects list (with the same filter). Press Back again: Leads. | | |
| 8.8 | Paste a deep link (for example /campaigns/sends/<id>/report) into a new tab, press Back. | Goes up to the page above (the send). On Home there is no Back. In Arabic the arrow points right. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Find businesses (with results) | | | | | | | | |
| Prospects list | | | | | | | | |
| One prospect (calls, link, Turn into a lead) | | | | | | | | |
| Add lead box | | | | | | | | |
| Source passports (list and box) | | | | | | | | |
| Proof needed (list and Add proof box) | | | | | | | | |
| Lead quality card and Quality column | | | | | | | | |
| Lead quality page (queue and per source) | | | | | | | | |
| Prospect rows, phone check, campaign path, smart Back | | | | | | | | |
