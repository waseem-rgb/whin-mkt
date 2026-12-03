# M09 · Journeys and automation — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M09-04 (the engine), M09-02 (triggers) and M09-03 (actions). The drag-and-drop canvas (M09-01) comes in wave 2. In this wave, steps are edited in a form, and the journey is shown as a tree.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports. Copy B is http://localhost:3220 with its API on :4220. Copy C is http://localhost:3230 with its API on :4230. Nothing in this module contacts a real provider: emails go to Mailpit, WhatsApp and SMS go to the local mock, and webhooks are only recorded, never called. All emails and numbers are fake samples.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` and `pnpm start:all`. A review copy uses its own folder and database: copy B is `whin-mkt-b` with database `whinmkt_b`, and copy C is `whin-mkt-c` with database `whinmkt_c`.
2. **Test mailbox (Mailpit):** http://localhost:8026 (copy B: http://localhost:8026 as well). It holds sign-in codes and journey emails.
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

## M09-04 · Journey engine: list, steps, versions, pause and stop

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open the app menu → **Journeys**. | The list shows "Diwali welcome" (Lotus Home, **Live**, trigger Form submitted, 5 steps, in journey 1, completed 3) with its last change. The **Settings** and **New journey** buttons are at the top. | | |
| 2 | Open "Diwali welcome". | The header shows **Live**, version 1, with the buttons **Edit steps · Test with a contact · Add a contact · Pause · Stop for good**. The **Steps** tab shows a tree: the trigger, the welcome email, the 2-day wait, "Opened an email?", then two columns **Yes · 1** (WhatsApp offer) and **No · 2** (reminder email). Each step shows counts such as "4 reached · 1 waiting" and "2 reached · 1 blocked". | | |
| 3 | Tab **Contacts**. | Four rows: Priya Shah and Rahul Mehta **Completed**, Anjali Rao **In journey** (at the wait), Vikram Joshi **Completed**. | | |
| 4 | Open **Vikram Joshi**'s row. | The **run log** opens. It lists every step with its time and outcome. The reminder email is **blocked**, with the reason "no consent" from the Compliance guard. It was not retried. | | |
| 5 | Open **Anjali Rao**'s row → **Skip the wait (test only)**. | "The waiting step is due now." Within a few seconds the run log shows the wait done, then the if/else, then a message step. The Steps tab counts change. (This button never shows in production.) | | |
| 6 | **Edit steps**. | A side sheet opens with the note "Saving changes to a live journey makes a new version…". It shows the trigger, the entry rule, the goal, and each step as a card. | | |
| 7 | In the sheet, set **Kind of step** = "Add or remove tags" → **Add a step**. Then in the new step's settings, add the tag `diwali-journey`. On the reminder email step, set **Then** = the new step. Press **Save**. | The page now shows **version 2** as live. The **Versions** tab lists version 1 (4 contacts) and version 2. Contacts already in the journey stay on version 1. | | |
| 8 | **Pause**. | "Paused. Contacts stay where they are until you resume." The status shows **Paused**, and the button is now **Resume**. | | |
| 9 | **Resume**. | "Resumed. Waiting steps continue." The status is **Live** again. | | |
| 10 | Open the app menu → **Journeys** → **Settings**. | The **Journey settings** sheet shows the frequency cap "3 marketing messages in 7 days", the webhook host `hooks.lotus-home.example`, and the webhook signing secret. Change the cap to 4 and **Save**: "Journey settings saved." Set it back to 3. | | |
| 11 | As **Rohan** (Viewer), open the same journey. | He sees the tree, the counts and the tabs, but **no** buttons for editing, pausing, stopping, adding contacts or testing. Journey settings are read-only ("Only an owner or admin changes these."). | | |
| 12 | As **Sam** (Agency), open Journeys. | Only Lotus Home journeys are listed. As **Layla** (Desert Bloom), open the address of the Lotus journey (copy it from step 2): the page says it is not found. | | |
| 13 | Switch the language to **العربية**. | The page is right to left. Status words, the tree labels (for example "نعم · 1") and the buttons are in Arabic. Numbers and dates follow the Arabic settings. Switch to **हिन्दी**: the words are in Hindi. | | |
| 14 | **New journey** → brand Lotus Home, name `Hand test journey` → **Create draft**. Without adding steps, press **Make live**. | Going live is refused with "Not ready to go live yet" and a list of what is missing (for example: no steps). | | |
| 15 | On the hand-test journey, open **Stop for good** and confirm. | The status becomes **Stopped**. Every contact left the journey. There is no button to make it live again. | | |

## M09-02 · Triggers

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | In a private window, open the Diwali form http://localhost:3200/f/fm_lotushome_diwali_0001 (copy B: port 3220). Send it with a new name, an email ending in `@example.com`, and the **email** consent ticked. Confirm the email from Mailpit. | Within a few seconds, the person appears on the journey's **Contacts** tab (**In journey**). The **Trigger log** tab shows "Form submitted" with the contact. The welcome email arrives in Mailpit. | | |
| 2 | Send the same form again with the same email. | The trigger log shows the event, but the contact is **not** entered a second time: the entry rule is "never again". | | |
| 3 | On "Diwali welcome", find the **Try the trigger (mock)** panel. | It is shown on this computer only. The buttons **Send a test purchase from the WHIN-Finance mock** and **Send a test stage change from the WHIN-CRM mock** are there. | | |
| 4 | Make a draft journey with trigger **Made a purchase** (purchases from WHIN-Finance invoices), one step "Add or remove tags" (`buyer`), and make it live. Press **Send a test purchase from the WHIN-Finance mock** and pick a Lotus Home contact. | "Sent. The journey picks it up within a few seconds." The contact enters the journey and gets the tag `buyer` (open the contact to check). | | |
| 5 | On that journey, **Add a contact** → search for a contact → **Add**. | "… is in the journey." The contact shows on the Contacts tab. | | |
| 6 | Tab **API enrolment** → **Make a new secret**. | The secret is shown **once** ("Copy it now"). Afterwards only "Ends with ····" is shown. The address `…/v1/public/journeys/<id>/enrol` is listed. Calls with a missing or wrong signature are refused. This is covered by the automated tests (`journeys.test.ts`). | | |
| 7 | As Layla (Desert Bloom), open **تهنئة عيد الميلاد**. | It is a **draft** in Arabic. Its trigger is **Date (birthday, anniversary)** on the field **Birthday**, at a set time of the company's day. **Test with a contact** on one of the contacts with a birthday shows whether they would enter. | | |
| 8 | Stop the hand-test journeys from steps 4 to 7 (**Stop for good**). | They show **Stopped**. | | |

## M09-03 · Actions

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | On "Diwali welcome", **Test with a contact** → find **Vikram Joshi** → **Run the test**. | A dry run, with nothing sent. It lists each step he would take. For the reminder email it says **Would be blocked** and gives the guard's reason (no email consent). | | |
| 2 | Run the same test for **Priya Shah**. | The welcome email: **Would be sent**. The wait: **Would wait until …** (a date 2 days on, inside the allowed hours). The if/else: **Would go the yes way** (she opened the email). The WhatsApp offer: **Would be sent**. | | |
| 3 | **Edit steps** on a draft journey. Open the **Kind of step** list. | The step kinds are: Send email, Send WhatsApp, Send SMS, Send push notification, Wait, If / else, Update a field, Add or remove tags, Add to or remove from a list, Change lead stage, Assign an owner, Create a task, Notify a team member, Send to WHIN-CRM, Ad audience, Call a webhook, End the journey. | | |
| 4 | Add **Send WhatsApp** with the Diwali template, leave **Offer code** empty, and press **Make live**. | Refused: the template needs an offer code, offer end date and store link. Fill them in (store link must start with https://), and the check passes. | | |
| 5 | Add **Call a webhook** with address `https://hooks.other.example/x`, then try to make the journey live. | Refused: the host is not on the allow-list. With `https://hooks.lotus-home.example/journey` it passes. When the step runs, the run log says the call was **recorded, not sent** (live webhook calls are off on this computer). | | |
| 6 | Add **Ad audience** (add to an audience) and run it for a contact **without** "personalised ads" consent. | The run log shows the step **blocked** (no consent). For a contact with that consent the step is done. Only a hashed email and phone are kept, and no ad platform is called (mock). | | |
| 7 | Add **Notify a team member** (pick Arjun) and **Create a task**. Run them by adding a contact by hand. | Arjun gets an Inbox notice naming the journey and the contact. A task appears for the chosen person. | | |
| 8 | Open **Settings → Audit log** (as Priya). | The journey's create, change, make live, pause, resume and stop entries are listed, plus the sends and field or tag changes made by journeys ("Journey", "Journey enrolment", "Journey settings"). | | |
| 9 | Clean up: stop or leave as draft every hand-test journey, and set the frequency cap back to 3 in 7 days. | Nothing else changed. | | |
