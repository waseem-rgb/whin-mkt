# M09 · Journeys and automation — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M09-04 (the engine), M09-02 (triggers) and M09-03 (actions). Wave 2 adds M09-01 (the drag-and-drop canvas, with a list view for phones and keyboards), M09-05 (a journey from one sentence, by the Journey agent) and M09-06 (starter journeys for India and the UAE). The form-based **Edit steps** sheet is still there; both save the same journey.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports. Copy B is http://localhost:3220 with its API on :4220. Copy C is http://localhost:3230 with its API on :4230. Every address below is given for the main copy, with the copy B and copy C ports next to it. Nothing in this module contacts a real provider: emails go to Mailpit, WhatsApp and SMS go to the local mock, and webhooks are only recorded, never called. All emails and numbers are fake samples.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` and `pnpm start:all`. A review copy uses its own folder and database: copy B is `whin-mkt-b` with database `whinmkt_b`, and copy C is `whin-mkt-c` with database `whinmkt_c`.
2. **Test mailbox (Mailpit):** http://localhost:8026 (copies B and C: http://localhost:8026 as well; copy B uses database `whinmkt_b`, copy C uses database `whinmkt_c`). It holds sign-in codes and journey emails.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. The engine runs inside the API every 5 seconds. "Within a few seconds" below means: wait about 10 seconds, then reload the page.
5. Sample data (from `pnpm db:reset`):
   - **Lotus Home "Diwali welcome"** is **Live** (version 1). Its trigger is the **Diwali gift enquiry** form. The steps are: welcome email → wait 2 days → "Opened an email?" → **yes**: WhatsApp Diwali offer (code DIWALI20, ends 15 November) / **no**: reminder email.
   - It has four contacts. **Priya Shah** finished on the yes way. **Rahul Mehta** finished on the no way. **Anjali Rao** is waiting on the 2-day wait. **Vikram Joshi**'s reminder was **blocked** because he has no email consent.
   - **Journey settings** (Lotus Retail) allow at most **3 marketing messages per contact in 7 days**. The webhook allow-list is `hooks.lotus-home.example`.
   - **Desert Bloom "تهنئة عيد الميلاد"** (birthday greeting) is an Arabic **draft** with a date trigger on the contact field **Birthday**. Two Desert Bloom contacts have a birthday filled in.
   - **Lotus Home "Diwali enquiry follow-up (AI draft)"** is a **draft** made "from a sentence" by the Journey agent: form → welcome email → wait 3 days → opened? → yes: WhatsApp Diwali greeting. The WhatsApp offer values are left **to fill**.
   - The AI runs on the local **fake** provider (`AI_PROVIDER=fake`): it reads the sentence with simple rules, never calls a real AI service, and costs nothing.

## M09-04 · Journey engine: list, steps, versions, pause and stop

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open the app menu → **Journeys**. | The list shows "Diwali welcome" (Lotus Home, **Live**, trigger Form submitted, 5 steps, in journey 1, completed 3) with its last change. The **Settings** and **New journey** buttons are at the top. | | |
| 2 | Open "Diwali welcome". | The header shows **Live**, version 1, with the buttons **Edit steps · Test with a contact · Add a contact · Pause · Stop for good**. The **Steps** tab shows the **canvas** (see M09-01). Press **List** to see the same steps as a tree: the trigger, the welcome email, the 2-day wait, "Opened an email?", then two columns **Yes · 1** (WhatsApp offer) and **No · 2** (reminder email). Each step shows counts such as "4 reached · 1 waiting" and "2 reached · 1 blocked". | | |
| 3 | Tab **Contacts**. | Four rows: Priya Shah and Rahul Mehta **Completed**, Anjali Rao **In journey** (at the wait), Vikram Joshi **Completed**. | | |
| 4 | Open **Vikram Joshi**'s row. | The **run log** opens. It lists every step with its time and outcome. The reminder email is **blocked**, with the reason "no consent" from the Compliance guard. It was not retried. | | |
| 5 | Open **Anjali Rao**'s row. Once her wait step shows **waiting** in the run log, press **Skip the wait (test only)**. (Pressed right after a contact enters, it only starts the wait; press it again once the step shows waiting.) | "The waiting step is due now." Within a few seconds the run log shows the wait done, then the if/else, then a message step. The Steps tab counts change. (This button never shows in production.) | | |
| 6 | **Edit steps**. | A side sheet opens with the note "Saving changes to a live journey makes a new version…". It shows the trigger, the entry rule, the goal, and each step as a card. | | |
| 7 | In the sheet, set **Kind of step** = "Add or remove tags" → **Add a step**. Then in the new step's settings, add the tag `diwali-journey`. On the reminder email step, set **Then** = the new step. Press **Save**. | The page now shows **version 2** as live. The **Versions** tab lists version 1 (4 contacts) and version 2. Contacts already in the journey stay on version 1. | | |
| 8 | **Pause**. | "Paused. Contacts stay where they are until you resume." The status shows **Paused**, and the button is now **Resume**. | | |
| 9 | **Resume**. | "Resumed. Waiting steps continue." The status is **Live** again. | | |
| 10 | Open the app menu → **Journeys** → **Settings**. | The **Journey settings** sheet shows the frequency cap "3 marketing messages in 7 days", the webhook host `hooks.lotus-home.example`, and the webhook signing secret. Change the cap to 4 and **Save**: "Journey settings saved." Set it back to 3. | | |
| 11 | As **Rohan** (Viewer), open the same journey. | He sees the canvas (read only: no palette, no Save, no Check) and the list, the counts and the tabs, but **no** buttons for editing, pausing, stopping, adding contacts or testing. Journey settings are read-only ("Only an owner or admin changes these."). | | |
| 12 | As **Sam** (Agency), open Journeys. | Only Lotus Home journeys are listed. As **Layla** (Desert Bloom), open the address of the Lotus journey (copy it from step 2): the page says it is not found. | | |
| 13 | Switch the language to **العربية**. Press **قائمة** (List). | The page is right to left. Status words, the tree labels (for example "نعم · 1") and the buttons are in Arabic. Numbers and dates follow the Arabic settings. Switch to **हिन्दी**: the words are in Hindi. | | |
| 14 | **New journey** → brand Lotus Home, name `Hand test journey` → **Create draft**. Without adding steps, press **Make live**. | Going live is refused with "Not ready to go live yet" and a list of what is missing (for example: no steps). | | |
| 15 | On the hand-test journey, open **Stop for good** and confirm. | The status becomes **Stopped**. Every contact left the journey. There is no button to make it live again. | | |
| 16 | **Quiet hours** (do this after 21:00 or before 10:00 India time, or skip it during the day). Make a journey with one step **Send WhatsApp** (Diwali template, offer code `DIWALI20`, end date `15 November`, store link `https://lotus-home.example/diwali`), make it live, and **Add a contact** who has WhatsApp consent (for example Priya Shah). | Within a few seconds the run log shows the WhatsApp step **waiting**, outcome "Moved to the allowed sending hours", due at the next 10:00 India time. **No** message line is shown under the step (nothing was sent), and the step counts say "1 waiting", not done. It does not count against the frequency cap. | | |
| 17 | On that contact's run log press **Skip the wait (test only)**. | Within a few seconds the WhatsApp step is **done**, "Sent", with "WhatsApp message: Sent". The contact got exactly **one** message (Messaging → recent messages). If it is still outside the allowed hours, the step simply waits again for 10:00. Stop the journey afterwards. | | |
| 18 | **Frequency cap**: in Journey settings set the cap to **1** in 7 days. Make two live journeys, each with one **Send email** step using the promotional "Winter sale preview email (EN)". Add the same contact (with email consent) to both. | One email is sent; the other step is **blocked**, reason "Frequency cap reached", and the step counts show it under **blocked**. Set the cap back to 3 and stop both journeys. | | |

## M09-02 · Triggers

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | In a private window, open the Diwali form http://localhost:3200/f/fm_lotushome_diwali_0001 (copy B: port 3220; copy C: port 3230). Send it with a new name, an email ending in `@example.com`, and the **email** consent ticked. Confirm the email from Mailpit. | Within a few seconds, the person appears on the journey's **Contacts** tab (**In journey**). The **Trigger log** tab shows "Form submitted" with the contact. The welcome email arrives in Mailpit. | | |
| 2 | Send the same form again with the same email. The form asks for email confirmation (double opt-in): **confirm the second email too**, from Mailpit. | Before you confirm, nothing new starts. After you confirm, the trigger log shows the event with "Not again (once per contact)": the contact is **not** entered a second time, because the entry rule is "never again". | | |
| 3 | First do **M09-06 step 3** (After a purchase is disabled while WHIN-Finance is not linked), or check it later as Layla. Then link the mocks: **Settings → Integrations** → **WHIN-Finance** → mode **Mock**, any test key → **Save** and **Test**; do the same for **WHIN-CRM**. | Both show **Connected (mock)**. Without these links, "Try the trigger (mock)" answers that the integration is not saved. | | |
| 4 | On "Diwali welcome", find the **Try the trigger (mock)** panel. | It is shown on this computer only. The buttons **Send a test purchase from the WHIN-Finance mock** and **Send a test stage change from the WHIN-CRM mock** are there. | | |
| 5 | Make a draft journey with trigger **Made a purchase** (purchases from WHIN-Finance invoices), one step "Add or remove tags" (`buyer`), and make it live. Press **Send a test purchase from the WHIN-Finance mock** and pick a Lotus Home contact. | "Sent. The journey picks it up within a few seconds." The contact enters the journey and gets the tag `buyer` (open the contact to check). | | |
| 6 | On that journey, **Add a contact** → search for a contact → **Add**. | "… is in the journey." The contact shows on the Contacts tab. | | |
| 7 | Tab **API enrolment** → **Make a new secret**. | The secret is shown **once** ("Copy it now"). Afterwards only "Ends with ····" is shown. The address `…/v1/public/journeys/<id>/enrol` is listed. Calls with a missing or wrong signature are refused, and a call sent again with the same signature counts as a repeat even with a new Idempotency-Key. This is covered by the automated tests (`journeys.test.ts`, `journeys-fix-round1.test.ts`). | | |
| 8 | As Layla (Desert Bloom), open **تهنئة عيد الميلاد**. | It is a **draft** in Arabic. Its trigger is **Date (birthday, anniversary)** on the field **Birthday**, at a set time of the company's day. **Test with a contact** on one of the contacts with a birthday shows whether they would enter. | | |
| 9 | Stop the hand-test journeys from steps 5 to 8 (**Stop for good**). If you linked the Finance and CRM mocks only for this test, disconnect them in Settings → Integrations. | They show **Stopped**. | | |

## M09-03 · Actions

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | On "Diwali welcome", **Test with a contact** → find **Vikram Joshi** → **Run the test**. | A dry run, with nothing sent. A line says "Branches count what they did since they entered on …". It lists each step he would take: the if/else goes the **no** way (he did not open the email). For the reminder email it says **Would be blocked** with the guard's reason: no email consent, and **only** that (no "unsubscribe link missing"). | | |
| 2 | Run the same test for **Priya Shah**. | The welcome email: **Would be sent**. The wait: **Would wait until …** (a date 2 days on, inside the allowed hours). The if/else: **Would go the yes way** (she opened the email after she entered). The WhatsApp offer: **Would be sent** (no "template missing"); when that time is outside 10:00–21:00 it adds "Waits for the allowed sending hours: …" with the next 10:00. | | |
| 2a | Run the test for a Lotus Home contact who was never in this journey (for example one you made in M09-02). | "Not in this journey yet…". The if/else says **Depends on what they do (if nothing happens: the no way)** and the test follows the no way. | | |
| 3 | **Edit steps** on a draft journey. Open the **Kind of step** list. | The step kinds are: Send email, Send WhatsApp, Send SMS, Send push notification, Wait, If / else, Update a field, Add or remove tags, Add to or remove from a list, Change lead stage, Assign an owner, Create a task, Notify a team member, Send to WHIN-CRM, Ad audience, Call a webhook, End the journey. | | |
| 4 | Add **Send WhatsApp** with the Diwali template, leave **Offer code** empty, and press **Make live**. | Refused: the template needs an offer code, offer end date and store link. Fill them in (store link must start with https://), and the check passes. | | |
| 5 | Add **Call a webhook** with address `https://hooks.other.example/x`, then try to make the journey live. | Refused: the host is not on the allow-list. With `https://hooks.lotus-home.example/journey` it is still refused until the company has a **webhook signing secret**: open Journeys → **Settings** → **Make a new signing secret** (the sample data has none). Then it passes. When the step runs, the run log says the call was **recorded, not sent** (live webhook calls are off on this computer). | | |
| 6 | Add **Ad audience** (add to an audience) and run it for a contact **without** "personalised ads" consent. | The run log shows the step **blocked** (no consent). For a contact with that consent the step is done. Only a hashed email and phone are kept, and no ad platform is called (mock). | | |
| 7 | Add **Notify a team member** (pick Arjun) and **Create a task** (title `Call about the Diwali offer`, owner Arjun). Run them by adding a contact by hand. | Arjun gets an **email in Mailpit** (not an Inbox notice) naming the journey and the contact. The contact's run log shows the task step **done** ("Task created"). The task is kept in the built-in pipeline (or WHIN-CRM when linked); there is no task list screen for journey tasks yet (see Known gaps). | | |
| 8 | Open **Settings → Audit log** (as Priya). | The journey's create, change, make live, pause, resume and stop entries are listed, plus the sends and field or tag changes made by journeys ("Journey", "Journey enrolment", "Journey settings"). | | |
| 9 | Clean up: stop or leave as draft every hand-test journey, and set the frequency cap back to 3 in 7 days. | Nothing else changed. | | |

## M09-01 · Journey canvas

Use a wide window (1440 px) unless the step says otherwise. Sign in as Priya (owner) or Arjun (marketer).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Open **Journeys → "Diwali welcome"**. | The **Steps** tab shows a switch **Canvas · List** and the canvas. On the left: **Steps to add** (17 kinds). In the middle: the trigger card "Form submitted · Diwali gift enquiry" with lines down to the welcome email, the wait, "Opened an email?", then a green **Yes** line to the WhatsApp offer and a dashed **No** line to the reminder. Each card shows its numbers (for example "4 reached · 1 waiting"). On the right: **Selected step** with a hint. | | |
| 2 | Press **Zoom in**, **Zoom out**, then **Fit**. Hold Ctrl (⌘ on a Mac) and scroll on the canvas. Drag the empty canvas. | The zoom % changes; **Fit** shows every step. Ctrl/⌘ + scroll zooms; dragging the background moves the view. | | |
| 3 | Make a draft: **New journey** → Lotus Home, name `Canvas test` → **Create draft**. Drag **Send email** from the palette onto the canvas. | The step appears where you dropped it, joined to the trigger (it is the first step). "You have changes that are not saved." with **Discard changes** and **Save**. | | |
| 4 | Drag **Wait** onto the canvas. Then drag from the small circle at the bottom of the email card onto the wait card. | A line now joins email → wait. | | |
| 5 | Select the wait card and press **If / else** in the palette. With the If / else card selected, press **Send SMS** in the palette, select the If / else card again and press **Send SMS** once more. | Pressing a palette step adds it after the selected step: the first SMS goes on the **Yes** side, the second on the **No** side, each with its line and label. | | |
| 6 | Try to drag a line from the last SMS back to the email card. | Nothing changes and a note says "That would make a loop…". | | |
| 7 | Drag a card to a new place, press **Save**, then reload the page. | "Journey saved." The cards stay where you put them. | | |
| 8 | Keyboard only: press Tab until a step card is focused, press **Enter**. Press the arrow keys (Shift + arrow for bigger steps). Press **Delete**. | Enter selects it (its settings show on the right). The arrows move it. Delete removes it, and the step before now leads to the step after. In **Selected step**, the **Then** / **If yes** / **If no** lists connect steps without a mouse. | | |
| 9 | Press **Check before going live**. | A list "N things to fix before going live", each named with its step (for example "Step 1 (Send email): Choose a template"). The cards with problems show **To fill** or "1 to fix" and a red edge. Fix them in **Selected step** and press **Check** again: "Ready to go live". | | |
| 10 | Press **Make live** with changes not saved yet. | The changes are saved first, then the journey goes live. If something is missing it is refused with "Not ready to go live yet", and the problems are put on the steps as in step 9. A journey with **no steps** is refused with "Add at least one step" (automated test: `journeys.test.ts`). | | |
| 11 | On the live "Diwali welcome", move a card and press **Save**. | The save bar says saving makes a new version. After saving, the **Versions** tab has a new version; contacts already in the journey stay on theirs. | | |
| 12 | Open an older version (the **Version** list above the canvas). | The canvas is read only: no palette, no ports, no Save. The canvas takes the wide column, with **Selected step** on the right; every card is readable (none cut off). | | |
| 13 | As **Rohan** (Viewer). | The canvas is read only and wide, as in step 12. As **Layla**, the Lotus journey's address is "not found". | | |
| 14 | Switch to **العربية**. | The canvas is mirrored: the **نعم** (yes) side is on the right, buttons and help are in Arabic. Arrow keys still move cards the way they point. | | |
| 15 | Make the window narrow (or use a phone, 390 px). | No canvas: the steps show as the list, with the note "On a small screen the steps show as a list…". | | |
| 16 | Clean up: stop or delete the `Canvas test` journey. | | | |

## M09-05 · A journey from a sentence (Journey agent)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open **Journeys**. | A card **Describe a journey** with a brand list, a text box and **Make a draft** (it shows only for people who may edit journeys **and** use AI agents; Rohan does not see it). | | |
| 2 | Brand **Lotus Home**. Type: `When someone fills the Diwali gift enquiry form, send the welcome email, wait 3 days, and if they opened it send the WhatsApp Diwali offer` → **Make a draft**. | "Draft made. N things are marked To fill." The new journey opens as a **Draft** (never live). The AI chip "Drafted by the Journey agent" shows the confidence in words, **Why?** reasons (which form and templates it used, what is left to fill) and "What you asked: …". The canvas shows: Form submitted (Diwali gift enquiry) → Send email (the brand's welcome template) → Wait 3 days → Opened? → yes: Send WhatsApp. | | |
| 3 | Select each step. | **About this step** explains why it is there. The WhatsApp step says it needs marketing consent. Press **Check before going live**: the offer values are **To fill**. | | |
| 4 | Type a sentence with a phone number or email in it, e.g. `When +91 98100 12345 fills the form send the welcome email`. | The draft's "What you asked" shows the number masked, not as typed. | | |
| 5 | Switch to **العربية** and type `عندما يملأ شخص النموذج، أرسل بريد الترحيب ثم انتظر يومين`. Then **हिन्दी**: `जब कोई फ़ॉर्म भरे, स्वागत ईमेल भेजें, फिर 2 दिन रुकें`. | Both make drafts with the same kind of steps; the notes and reasons are in that language. | | |
| 6 | Brand **Lotus Kids** (it has no templates). Ask for something the brand does not have, e.g. `When someone fills a form send the Christmas SMS`. (On Lotus Home the fake AI picks the brand's only SMS template, so use Lotus Kids.) | The step is still made, but its template is **To fill** (the agent only uses this brand's own templates, forms and lists; it never invents one). The confidence is lower (about 0.45). | | |
| 7 | Open **Settings → AI** and turn the **Journey** agent off. Try again. | Refused, saying the agent is off. Turn it back on. (The daily cap and the AI budget also stop it; covered by the automated tests in `journeys-wave2.test.ts`.) | | |
| 8 | Open **Settings → Audit log**. | "Created · Journey" by **Journey agent**, with the run id and confidence. | | |
| 9 | Open the sample **"Diwali enquiry follow-up (AI draft)"**. | A draft with the AI chip and the offer values to fill. | | |

## M09-06 · Starter journeys

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya (India), **Journeys → Starter journeys**. | Eight starters for India: Welcome series, Abandoned enquiry follow-up, Birthday or anniversary, **Diwali** greetings and offer, Win-back, Lead nurture after a form, After a purchase (WHIN-Finance), Review request. Each card shows its trigger, steps, how many messages are **marketing (needs consent)** or **service**, what you fill in and what to expect. | | |
| 2 | Look at the **Diwali** card. | "Next: Diwali, <date>" (marked approximate where the pack says so) and "Sends at 12:00, inside the allowed hours (10:00–21:00)". | | |
| 3 | Look at **After a purchase**. | While WHIN-Finance is not linked, its button is disabled and it says "Needs the WHIN-Finance link…". Everything else works without Finance. | | |
| 4 | **Use this starter** on **Welcome series** → Lotus Home, language English → **Make draft**. | "Draft made from the starter…". The journey opens as a **Draft** with the banner "Made from a starter journey" and the list of things to fill. On the canvas each message step shows **Marketing message: needs consent** or **Service message**; **About this step** has suggested words. **Check before going live** lists the templates to choose. | | |
| 5 | Make another one in **हिन्दी**. | The name, notes and suggested words are in Hindi. | | |
| 6 | As Layla (UAE), open **Starter journeys** (in Arabic). | Eight starters for the UAE, with **Ramadan and Eid** instead of Diwali: "Sends at 11:00, inside the allowed hours (09:00–18:00)" — well before iftar. Make a draft: it is in Arabic. | | |
| 7 | As Rohan (Viewer). | He sees the gallery but no **Use this starter** buttons ("Making a draft needs the right to edit journeys."). As Sam (Agency), only Lotus Home is in the brand list. | | |
| 8 | **Settings → Audit log**. | "Created · Journey", with the starter it came from. | | |
| 9 | Clean up: delete or stop the drafts you made. | | | |
