# M16 · Surveys and feedback — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

M16 covers **M16-01** (NPS and CSAT surveys: ready texts in English, Arabic and Hindi, sent by email or WhatsApp after a delivery or every quarter, not too often to the same person, the answer kept on the contact), **M16-02** (the survey builder: question types, "show only if" logic, a hosted link and embed code, anonymous surveys, CSV export) and **M16-03** (feedback to action: promoter / passive / detractor segments, a call-back task for unhappy customers, a referral invite for happy loyalty members, an AI summary of the comments). Everything is in the **Surveys** app (Menu → Automate). Emails go only to the test mailbox (Mailpit); nothing leaves this Mac. Working decisions: WD-213 to WD-217 (`docs/compliance/working-decisions.md`).

## Before you start

You test the main copy at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`, Mailpit http://localhost:8026). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Signing in.** The password is `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. Sample data (from `pnpm db:reset`):
   - **Customer NPS** (Lotus Home, open, every quarter, English and Hindi) with 7 answers: promoters **Aarav Sharma** (10), **Meera Joshi** (9), **Rohan Das** (9); passive **Diya Reddy** (8); detractors **Ananya Iyer** (4, late delivery), **Pooja Menon** (5, in Hindi) and **Kabir Singh** (3, damaged table). NPS **0**.
   - **Delivery CSAT** (open, after a delivery, 2 days later) with one answer (5 / 5).
   - **Showroom visit feedback**: a custom, **anonymous** survey in **draft** with a rating, a multiple choice and a "what should we improve" question shown only for low ratings.
   - Desert Bloom: **استطلاع رضا العملاء** (Arabic NPS, open) with three answers. Desert Bloom's email is in **sandbox**, so its invites are **blocked** by the Compliance guard.
4. The survey worker checks after-delivery and quarterly surveys about **once a minute**.

## M16-01 · NPS and CSAT surveys

1. As **Priya**, open **Surveys**. Expected: NPS **0** for the last 90 days (NPS answers only), 8 answers (7 NPS + 1 CSAT), 3 promoters, 3 detractors with 3 follow-up tasks; the list shows Customer NPS, Delivery CSAT (5.0 / 5) and the showroom draft.
2. Open **Customer NPS** → **Results**. Expected: the promoters / passives / detractors bars (3 · 1 · 3) and the 7 answers with names, scores, groups and comments. The detractors show **Task created**.
3. Open **Questions**. Expected: the questions are locked (answers came in), and each text has English and Hindi. Tick **العربية** under Languages: the Arabic boxes appear already filled from the template.
4. Make a new survey: back on **Surveys**, press **NPS survey**. Expected: a draft opens with the ready NPS questions in English, Arabic and Hindi.
5. On **Sending**: keep **Email**, set **Send** to **When you send it**, **Not again within** 30, press **Save**. Expected: a note at the top says survey invites are marketing messages (only people who agreed get them).
6. Find a contact with email consent: Audience → any Lotus customer → Consent shows Email **given** (or give it there). Make sure they had no survey in the last 30 days (Meera, Aarav… already had one — pick someone else, or add a new contact with your own test address `you@example.test` and give email consent).
7. Press **Open survey**, then **Send now**. Expected: a message like "Sent 1; … surveyed recently; … blocked (no consent or address)". Contacts without consent are **blocked**, never emailed.
8. In **Mailpit**, open the email "How are we doing?". Expected: from `feedback@…`, the brand name, the 0–10 score row, an **Answer the survey** button and an **Unsubscribe** link at the bottom.
9. Click **8** in the email. Expected: the survey page opens (address `/s/…`) with 8 already chosen, the Lotus Home name at the top and **no** name or email of the person anywhere. Add `?lang=hi` to the address: the page is in Hindi. Send the answer. Expected: "Thank you for your feedback!". Open the same link again: "You have already answered this survey".
10. Back in the survey → **Results**: the new answer (passive, 8). Open that contact in **Audience**: **Survey answers** shows the latest score, and the timeline shows **Answered a survey**.
11. Press **Send now** again. Expected: the person is counted as **surveyed recently** (not emailed twice).
12. After delivery: open **Delivery CSAT** → Sending, set **Days after delivery** to **0** and save. On a consented contact who had no survey recently, add a timeline event **Order delivered** (API: `POST /v1/contacts/<id>/events` with `{"type":"order_delivered","summary":{"order":"D-1"}}`). Within about a minute, Mailpit shows "How was your order?" with the 1–5 row.
13. As **Layla** (Desert Bloom), open the Arabic NPS: the screen is right to left; **Send now** reports the invites as **blocked** (sandbox).
14. As **Rohan** (Viewer): Surveys opens read only (no New survey, no Send now); answers show **Hidden** instead of names.

## M16-02 · Survey builder

1. As **Arjun**, open **Showroom visit feedback** → **Questions**. Expected: three question cards; the third says **Show only if** "How was your showroom visit?" is 1, 2 or 3.
2. Press **Add question**, choose **One choice**, give two choices, press **Save**. Expected: "Saved." Try a question with only one choice: the save shows "A choice question needs 2 to 20 options."
3. Open **Link and embed**. Expected: a warning that the survey is not open, the hosted link `…/s/<16 letters>` and an `<iframe …>` embed code with Copy buttons.
4. Press **Open survey**. Open the hosted link in a private window. Rate **2**: the "What should we improve?" question appears and is needed. Rate **5**: it disappears. Send an answer with rating 5 and two choices. Expected: Thank you. The page says your answers are anonymous.
5. Open the link with `?embed=1` in an `<iframe>` (or just the address): the page shows without the brand line and can be framed by another site. A personal invite link (`…/s/<43 characters>` from an email) cannot be framed by another site.
6. Back on **Results**: the answer shows **Anonymous** and via **Link**. Its time is rounded down to the hour (anonymous surveys keep no exact time). The questions are now locked, and so is **Anonymous**: switching it off now shows "Invites have gone out or answers have come in, so whether the survey is anonymous can no longer change."
6a. Busy hosted link: many people can answer the hosted link in the same hour (each address up to 30 answers in 10 minutes; the link as a whole up to 2,000 an hour). A personal invite link still takes at most 20 tries an hour.
7. Press **Export CSV** as Priya. Expected: a file with `response_id, submitted_at, contact_name, contact_email, via, language, score, category` and one column per question; multiple choices joined with "; ". As Rohan (Viewer) the export has **no** name or email columns.

## M16-03 · Feedback to segments and CRM

1. As **Priya**, on **Surveys** press **Make feedback segments**. Expected: "3 segments made". In **Audience → Segments**: **Survey promoters**, **Survey passives**, **Survey detractors** (rule: "latest survey answer is …" in the last 365 days). Pressing again makes no duplicates.
2. Open **Survey detractors** → edit: the condition shows **Survey answer · is · Detractor (latest score)**. Build your own segment with **Survey answer → Answered a question with…**, key `reason`, answer text: the preview counts people.
3. Detractor task: send an NPS invite to a consented test contact (as in M16-01) and answer **3**. Expected: on **Results** the answer shows **Task created**; in **Leads** (pipeline) a task "Call back: unhappy customer (…, score 3)" appears for that contact. With WHIN-CRM linked (Settings → Integrations, mock), the task goes to WHIN-CRM instead and shows **Task in WHIN-CRM**.
4. Promoter referral: pick a loyalty member with email consent who had no survey (Loyalty → Members; give email consent on the contact). Send them an NPS invite and answer **10**. Expected: the thank-you page shows their personal referral link `…/ref/<code>`, Mailpit has "Share Lotus Home with a friend" with the same link and an Unsubscribe link, and Results shows **Referral invite sent**. A promoter who is not a loyalty member, or whose loyalty programme is another brand's than the survey's, gets no referral (Results: "Not a loyalty member").
5. AI summary: open **Customer NPS** → Results → **Summarise comments**. Expected: an AI chip "6 comments. Most talk about Delivery and timing." with confidence and the themes (Delivery and timing · mostly negative, Price and offers, …). Switch the app language to Arabic and press again: the summary is in Arabic. Viewers do not see this card.
6. Erasure: erase one detractor (Audience → contact → Privacy → erase). Their answer stays in the figures but shows no name and no comment, and their invites no longer name them.

## Screens

EN Lotus and AR Desert Bloom at 1440 px and 390 px: `screens/m16/`.
