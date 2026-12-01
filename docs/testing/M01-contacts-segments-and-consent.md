# M01 · Contacts, segments and consent — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. Do the sections in order; each one counts on what the earlier ones did.

1. **Docker Desktop** is running (whale icon in the menu bar). Open **Terminal** and go to the repo: `cd ~/Projects/whinora-marketing/whin-mkt`.
2. Run `pnpm db:reset` → it ends with "Database whinmkt is fresh: …". This puts back the sample data the steps count on: 25 sample contacts in each company, their consent records and timelines, and the sample privacy notices (Lotus Retail: English and Hindi version 2, with version 1 older; Desert Bloom: English and Arabic version 1). No CRM is connected.
3. Run `pnpm start:all` and leave the window open until it says "WHIN-MKT workspace running on http://localhost:5180". Then open **http://localhost:3200** in the browser (the app; 5180 is only the project workspace, not the app).
4. **Signing in.** All sample people use the password `Whin-Mkt-Local-2026`. After the password, open the test mailbox http://localhost:8026, click the newest message to that address and type the 6-digit code from its subject.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India; brands Lotus Home and Lotus Kids) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency (Lotus Home only at Lotus Retail) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

5. To change the language: avatar (top right) → **Language**. Phone width: make the window narrow (about 390 px) or use Chrome's device toolbar.
6. **Reporting a problem:** write `Fail` in the Result column and what you saw in Notes (exact message, person, language, width); otherwise `Pass`.

---

## M01-01 · Contact record

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

Everything here works with **no CRM connected** (WHIN-MKT on its own). Steps 1.12–1.13 then connect the mock CRM.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Sign in as **Priya**. Menu → **Contacts & segments**. | The **Contacts** page opens with the count badge **25**. Each row shows name (with a "Sample" chip), email, phone like `+919820007919`, coloured consent chips such as "Email: Given" (green) and "SMS: Withdrawn" (grey), tags and city. The app is no longer "Coming soon" in the Menu. | | |
| 1.2 | Type `iyer` in the search box. | After a moment only **two** rows remain, both "Ananya Iyer" (Chennai). Clear the search: 25 rows again. | | |
| 1.3 | Set **Consent for** = SMS and **Consent status** = Withdrawn. | Only contacts whose chip says "SMS: Withdrawn" are listed. Set **Consent status** back to "Any status". | | |
| 1.4 | **More filters** → Tag = `vip`. Then **Columns** → tick **Source** and untick **City**. Reload the page (⌘R). | Only contacts with the `vip` tag. The Source column shows and City is hidden, also after the reload (the column set is kept on this device). Put City back. | | |
| 1.5 | Click **Add contact**. Fill First name `Meena`, Last name `Krishnan`, Email `ananya.iyer@example.in`, then click into the Phone field. | A yellow box appears straight away: "**Ananya Iyer already has this email.**" with a link **Open Ananya Iyer**. | | |
| 1.6 | Change Email to `meena.k@example.in`, Phone `98450 12345`, WhatsApp `98450 12345`, Language Hindi, City `Chennai`, Tags `vip, Diwali`, keep brand **Lotus Home** ticked. Click **Save**. | The contact page of **Meena Krishnan** opens. Header shows `meena.k@example.in` and `+919845012345`; all five consent chips say "Not asked" (orange). Details tab: Language हिन्दी, Tags `vip` and `diwali`, Country IN. | | |
| 1.7 | Open **Add contact** again: First name `Test`, Phone `050 123 4567` (a UAE local number), Save. | The Phone field says "Enter a valid phone number, with the country code if it is from another country." Change it to `+971 50 123 4567` → it saves; the phone shows as `+971501234567`. | | |
| 1.8 | On Meena's page: **Edit** (Details tab), change the email to `aarav.sharma@example.in`, **Save**. | Saving is refused with "A contact with this email or phone number already exists." and the yellow box names **Aarav Sharma**. **Cancel**: the email stays `meena.k@example.in`. | | |
| 1.9 | Open the **Timeline** tab of Meena. Click **Add note**, type `Called back`, **Save**. | The timeline lists "Note · Called back" on top and "Contact created" below, each with date and time. | | |
| 1.10 | Back on Contacts, open **Aarav Sharma** → **Timeline**. | Events such as "Visited a page · /diwali-offers", "Message sent · Your Diwali offers…" and "**Purchase** · LR-202601 · ₹1,849.00" (Indian number format). No message text is shown. | | |
| 1.11 | Contacts → **Possible duplicates**. Find the pair **Aarav S.** / **Aarav Sharma** ("Same phone number"). Click **Keep Aarav Sharma** → **Merge**. | "Merged into Aarav Sharma." The pair disappears. Aarav Sharma's Timeline now also shows "Merged with another contact"; his Consent history shows records marked "Copied from a merged contact". Opening Aarav S. (via the browser back button) shows "This contact was merged into another one." and the **Archived** chip. | | |
| 1.12 | Settings → **Contact fields** → **Add field**: Key `tier`, Name in English `Tier`, Type Choice, Choices `Gold` and `Silver` (one per line), **Save**. Then open Meena → **Edit**. | The field list shows Tier · `tier` · Choice · No · Active. Meena's edit form has a **More fields** section with "Tier". Pick Gold, Save → Details shows Tier Gold. | | |
| 1.13 | Meena → **CRM** tab. | "No CRM connected" with a short explanation. Nothing else changes: WHIN-MKT works on its own. | | |
| 1.14 | Settings → Integrations → **WHIN-CRM** card: Mode = Mock, **Save**, **Test connection**, then **Sync now**. Go back to Contacts. Then edit Meena's city to `Madurai` and Save, and open her **CRM** tab. | After Sync now, the list has new contacts with source `crm` (from the mock CRM) and none of their consent chips are shown (no consent is taken from the CRM). Meena's CRM tab shows **Synced** with a CRM id starting `crm-` and the time. | | |

## M01-03 · Consent ledger

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As **Priya**, open **Meena Krishnan** → **Consent** tab. | Five rows: Email, WhatsApp, SMS, Calls, Profiling — each "Not asked" with **Record consent** and **Object**. "History" says "No consent recorded yet." | | |
| 3.2 | Email → **Record consent**. In the dialog type `Asked in the showroom` as proof → **Record consent**. | "Email: consent recorded." The Email row turns green "Given", "Since <today>". History shows Email · Given · source "Entered by staff", **Notice हिन्दी v2** (her language's current notice), Proof "Asked in the showroom", Recorded by Priya Sharma. The header chip says "Email: Given". | | |
| 3.3 | Email → **Withdraw** → **Withdraw**. | One click and a confirm, like giving it. The row turns grey "Withdrawn"; History now has two records, the newest on top; the first is still there unchanged. | | |
| 3.4 | Go to Contacts, set Consent for = Email, Consent status = Withdrawn. | Meena Krishnan is in the list (consent status is available to filter on, as segments will). | | |
| 3.5 | Meena → Consent → WhatsApp → **Object** → **Object**. | WhatsApp shows red "Objected". Its only action left is **Record consent** (no Withdraw). | | |
| 3.6 | Meena → **Timeline**. | "Consent changed · Email: Given", "Consent changed · Email: Withdrawn", "Consent changed · WhatsApp: Objected". | | |
| 3.7 | Open **Isha Kulkarni** → Consent. | History shows records with source **Form**, an IP address (`49.36.10.20`), Device (an iPhone browser), and Notice English v1; her SMS record from a form also shows its proof. | | |
| 3.8 | Open **Aarav Sharma** → Consent (after 1.11). | Records copied from Aarav S. are marked "Copied from a merged contact" and keep their original dates, source and proof. | | |
| 3.9 | Settings → **Audit log**. Look at the newest entries. | Entries "create · consent" for Meena's three changes (purpose, status, source — no IP or device), and "create/update · contact" entries where the email shows masked like `m***@example.in` and phones like `+91******2345`. | | |
| 3.10 | Sign in as **Arjun** (Marketer). Open any contact → Consent. | Arjun can also record, withdraw and object (contacts:edit). | | |
| 3.11 | Sign in as **Rohan** (Viewer). Menu → Contacts & segments. | A "no access" page instead of the list (viewers never see personal data). | | |
| 3.12 | Sign in as **Sam Agency** at Lotus Retail. Open Contacts. | Only contacts of **Lotus Home** are listed: right after a fresh `pnpm db:reset` the badge says **19** (Priya sees 25); after M01-01 it also counts Meena, the Test contact and the CRM contacts (all Lotus Home), and Aarav S. is gone (merged). No Lotus Kids-only contact (e.g. Diya Reddy, Meera Joshi) is listed. Add contact offers only the Lotus Home brand. | | |
| 3.13 | As **Layla** (Desert Bloom), open Contacts. | Only Desert Bloom's 25 contacts with Gulf names and `+971` numbers; none of Lotus Retail's. Some show "WhatsApp: Objected" (red). | | |
| 3.14 | Switch the language to **العربية**, open a contact → Consent. Then to **हिन्दी**. | The page is right-to-left in Arabic; purposes, statuses and buttons are in Arabic, then in Hindi. Emails and phones stay left-to-right. | | |

## M01-04 · Privacy notices

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As **Priya**: Settings → **Privacy notices**. | "Required languages: English, हिन्दी" and a green "Every required language has a current notice." The table lists English v2 (**Current**), English v1 (**Older version**), Hindi v2 (Current), Hindi v1 (Older version), each with its effective date. | | |
| 4.2 | Below, look at the **Public link** lines and click **Copy link** next to हिन्दी, then paste the link in a **private window** (not signed in). | "Link copied." The private window opens the Hindi notice of Lotus Retail **without signing in**: title, "संस्करण 2 · 1 नवंबर 2026 से लागू", the text with its lists, and a link to "English". | | |
| 4.3 | In the private window change the end of the address from `/hi` to `/ar`. | The English notice is shown with a line saying it is not yet available in the asked language. | | |
| 4.4 | Back as Priya, the table row English v2 → `…` → **Preview**. | A dialog shows the notice text as the public page does. Close it. | | |
| 4.5 | **New version**: Language English, Title `Lotus Retail privacy notice`, Text `Test version 3`, Effective from = **tomorrow**, **Save draft**. | "Draft saved." A row English v3 · **Draft**. | | |
| 4.6 | Its `…` → **Edit draft**, change the text to `Test version 3, edited`, Save draft. | Saved. Still a Draft. | | |
| 4.7 | Its `…` → **Publish** → read the dialog → **Publish**. | The dialog says it cannot be changed once published and becomes current on tomorrow's date. After publishing: "English v3 published." The row shows **Published, not yet in force**; English v2 is still **Current**. The `…` menu of v3 has no Edit or Publish any more. | | |
| 4.8 | Refresh the public English page (`…/en`) in the private window. | Still version 2 (v3 is current only from tomorrow). | | |
| 4.9 | Look at **Consented under an older version** below. | A list of contacts (e.g. Ananya Iyer, Isha Kulkarni) whose latest consent was given under English or Hindi **v1** while v2 is current, with purpose and date. Click a name → that contact opens. | | |
| 4.10 | Sign in as **Layla** (Desert Bloom) → Settings → Privacy notices. | "Required languages: English, العربية"; English v1 and Arabic v1 are Current. Desert Bloom's public Arabic page opens right-to-left (open the Arabic public link). | | |
| 4.11 | As Layla: **New version**, Language हिन्दी, any title and text, Effective from today, Save draft, then **Publish**. | Published; the green "every required language" note stays (Hindi is not required in the UAE). | | |
| 4.12 | Sign in as **Arjun** (Marketer) → Settings → Privacy notices. | He can read everything (versions, public links, the older-version list) but sees "Only Owners and Marketing managers can write and publish notices." and no **New version** button. | | |
| 4.13 | Sign in as **Kavya** (Marketing manager) → Privacy notices. | **New version** is there (Owners and Marketing managers manage notices). | | |

## M01-02 · Import contacts with consent proof

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

Sample files: `docs/testing/samples/m01-import-contacts.csv` (3 Indian and 1 UAE contact, and **one bad row**) and `docs/testing/samples/m01-import-contacts.xlsx` (Arabic column names; Indian and UAE rows).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As **Priya**: Contacts → **Import**. | "Import contacts" with four steps: Upload · Map columns · Consent · Review. Below: "Import history" (empty or earlier imports). | | |
| 2.2 | Click **Choose a CSV or Excel file** and pick any PDF or image. | "Choose a CSV (.csv) or Excel (.xlsx) file." Nothing else happens. | | |
| 2.3 | Choose `m01-import-contacts.csv`. | Step 2: "m01-import-contacts.csv: 5 rows". Each column shows two sample values and is already matched: First name, Last name, Email, Mobile → Phone, City, Country, Language, Tags, Email consent → Consent: Email, WhatsApp consent → Consent: WhatsApp. | | |
| 2.4 | Set **Email** to "Do not import" and **Mobile** to "Do not import". | "Map at least one column to email, phone or WhatsApp." and **Next** is greyed out. Put Email back to Email and Mobile back to Phone. **Next**. | | |
| 2.5 | Consent step: choose **Bought or scraped**. | The purpose choices disappear and a note says a bought or scraped list can never be used for marketing; contacts will be imported as not marketable. Switch back to **We collected it ourselves**. | | |
| 2.6 | Leave every purpose on "No consent". | A note says the contacts will be imported as **not marketable** (no consent recorded). | | |
| 2.7 | Set **Email** to "From a column in the file" and **WhatsApp** to "From a column in the file". | A "Proof of consent" box appears; **Check every row** is greyed out until "How was consent collected?" and "Date collected" are filled. Type `Diwali store sign-up sheets`, pick 20 Oct 2026, notice = the English v2, reference `Box 4`. **Check every row**. | | |
| 2.8 | Review step. | "3 problems found", all on row 6: Email (not a valid email), Mobile (not a valid phone number) and Email consent ("Use yes or no…"). "Nothing will be imported until every row is right." | | |
| 2.9 | Click the grid's **Export / CSV** button. | A CSV downloads with Row, Column, Problem. Then click **Fix and upload again**. In Finder, copy `docs/testing/samples/m01-import-contacts.csv` to the Desktop and open the copy with **TextEdit**. Menu **Format → Make Plain Text** (if offered), delete the last line (Layla Haddad), then **File → Save** keeping the name ending `.csv` and the encoding **Unicode (UTF-8)**. | | |
| 2.10 | Upload the fixed file, accept the mapping, same consent choices and proof, **Check every row**. | No problems. Counts: 4 new contacts, 3 marketable, 1 not marketable, consent records. The preview shows each row with "New" and its consent chips (Kavya Nair: "Not marketable"). Indian mobiles show as +91…, Omar's as +971…. | | |
| 2.11 | **Import 4 contacts**. | "Import finished" with the counts; the history lists the file, Priya Sharma, the time, **Imported**. | | |
| 2.12 | Contacts → search `priya.sharma.sample` → open her → Consent tab and Timeline. | Consent: Email **given** and WhatsApp **given**, source Import, date 20 Oct 2026, proof mentions the file and "Diwali store sign-up sheets". Timeline: "Imported" and consent events. | | |
| 2.13 | First open **Kavya Nair** (imported in 2.11) → Consent. Then import the same fixed CSV again, choose **Update their details**, consent Email "Everyone in the file agreed", proof filled. | Before: Kavya's row in the file says `no` for email, so her Email shows **Withdrawn** (source Import). The import: 4 updated, 0 new. Afterwards Kavya's Email is **still Withdrawn**: an imported "given" is dated the collection day, never later than her withdrawal, so it does not override it. | | |
| 2.14 | Import `m01-import-contacts.xlsx`. Then Settings → **Audit log**. | The Arabic headings are matched automatically (الاسم الأول → First name, البريد الإلكتروني → Email…). After importing, the audit log has an **import** entry by Priya with the file name and counts, and **no** email addresses. | | |

## M01-08 · Preference centre and unsubscribe

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | As **Priya**, open the contact **Arjun Nair** (Lotus Home, email consent given). Header **Actions** (`…`) → **Copy preference link**. | A green message: "Preference link copied. Send it only to this person: it opens their preferences without a password." Settings → Audit log shows a new entry **Exported · contact · Arjun Nair** (the link itself is not in the log). | | |
| 8.2 | Paste the link in a **private window** (not signed in). | "Your message preferences" with **Lotus Home** above the title (never empty or "null"), in English, "Hello Arjun…", "For a***@example.in", one tick box per purpose (Email ticked), links to the privacy notice and the other languages. | | |
| 8.3 | Switch to **العربية**. | The page turns right-to-left and Arabic. | | |
| 8.4 | Untick **Email**, tick **SMS**, **Save my choices**. | "Saved. Your choices apply to the very next message." | | |
| 8.5 | As Priya, the contact → Consent tab. | Two new records: Email **withdrawn** and SMS **given**, source **Preference centre**, with the address and browser as proof. | | |
| 8.6 | Back in the private window: **Unsubscribe from all marketing**. | Saved; every box is unticked. The contact's consent shows every purpose withdrawn. | | |
| 8.7 | Change one letter in the middle of the link and open it. | "This link is not valid any more" (no other details). | | |
| 8.8 | In the private window change `/preferences/` in the address to `/u/` and open it. | It moves to an "Unsubscribe from emails" page: **Lotus Home** on top and "You will stop getting marketing emails from Lotus Home." with one **Unsubscribe** button; nothing changes until you press it. Press it → "Done. You will get no more marketing emails from us." | | |
| 8.9 | One-click (what Gmail does): in Terminal run `curl -i -X POST -d "List-Unsubscribe=One-Click" "<the /u/ address from 8.8>"`. | `HTTP/1.1 200`. The contact's email consent is withdrawn (already withdrawn: no new record). | | |
| 8.10 | In the private window open `http://localhost:3200/preferences/abc.def.ghi`. | "This link is not valid any more". Links cannot be guessed; an erased contact's links stop working too (M01-05 step 5.9). | | |
| 8.11 | Settings → **Privacy requests** → **Try a STOP message**: Channel SMS, From number `+919820031676` (**Diya Reddy**, Lotus Kids, SMS consent given), Message `stop`. **Receive this message**. | "Opted out: consent withdrawn" and the reply "You will no longer get marketing messages from Lotus Kids on this channel. Reply START to join again." Diya's SMS consent is **Withdrawn**, source **STOP keyword**, and her timeline shows it. | | |
| 8.12 | Same number, Message `START`. Then Channel **WhatsApp**, same number, `START`. | SMS: "Opted in again" and the reply "You will get marketing messages from Lotus Kids on this channel again. Reply STOP to stop." WhatsApp: "START not allowed: no earlier consent on this channel" (re-opt-in only on the channel that was stopped). | | |
| 8.13 | Message `रोकें` on SMS. Then `please stop calling` . | First: opted out (Hindi keyword). Second: "Not a keyword: an ordinary message". | | |
| 8.14 | Sign in as **Layla** (Desert Bloom) → Settings → Privacy requests → test form: SMS, a Desert Bloom contact's phone (with SMS consent), Message `B`. | Opted out; the reply is in the contact's language (Arabic for Arabic contacts). | | |

## M01-05 · Data-subject rights requests

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As **Priya**: Settings → **Privacy requests**. | "Requests from people about their data. Each must be answered within 30 days." Three sample requests; one (a copy of their data, Ananya Iyer) shows **Overdue** in red, and a line "Overdue requests: 1. They are also in the Inbox." | | |
| 5.2 | Open the **Inbox** (header icon). | An item "Rights request #… (access) due …" raised by "Privacy due dates", high risk, with the reason saying it was due on that date. **Approve** it. Back on the request: History shows "Seen in the Inbox". | | |
| 5.3 | **Record a request**: person = any sample contact, What do they ask for = "A copy of their data", Received by = Email, a note. **Record request**. | "Request #… recorded." The request page opens: status **New**, due date = today + 30 days, History "Received" by Priya. | | |
| 5.4 | **Download data (JSON)**. | A file `personal-data-request-<n>.json` downloads with profile, custom fields, consent history (with proof), timeline, imports and rights requests. | | |
| 5.5 | **Download data (PDF)**. | A readable PDF "Personal data held by Lotus Retail" with the same sections. History shows "Data downloaded" twice (JSON, PDF). | | |
| 5.6 | **Start working on it**, then **Mark completed** with outcome `Sent by email`. | Status **In progress**, then **Completed**; History: Received, Started, Data downloaded, Completed. The actions disappear. | | |
| 5.7 | Record an **Object to marketing** request for another contact; open it → **Record objection for all purposes**. | Completed; the contact's consent shows **objected** for Email, WhatsApp, SMS, Calls and Profiling. | | |
| 5.8 | Record an **Erase their data** request for `kavya.nair.sample@example.in` (imported in M01-02). Open it → **Erase personal data**. Type `erase` (lower case). | The confirm button stays disabled until you type `ERASE` exactly. Type `ERASE` → confirm. | | |
| 5.9 | After erasing. | "The person's data was erased." Status Completed; the person shows as "Erased person". Contacts list → filter Archived: the contact has no name/email/phone. Its consent records are still listed. **Restore** is refused: "This person's data was erased…". | | |
| 5.9a | As Priya: Contacts → **Add contact**, Email `kavya.nair.sample@example.in`, **Save**. | Saving is refused with a yellow box: "This email or phone number belonged to a person whose data was erased at their request…" and a tick box "The person asked to be added again: save anyway" (only Owners and Marketing managers see it; Arjun sees "Only someone who manages privacy requests can add this person again."). **Cancel** (do not add her). | | |
| 5.10 | Import `m01-import-contacts.csv` (fixed) again with **Update their details**. | The review counts "1 erased people, not re-added": Kavya is not re-imported. | | |
| 5.11 | Settings → Audit log, filter the erased contact. | An **erase** entry naming the request, the fields erased and "tombstones: 1"; it contains no name, email or phone. | | |
| 5.12 | Open Arjun Nair's preference link again (M01-08 step 8.1) in the private window → **Delete my data**. | A dialog "Ask us to delete your data?" says a confirmation link will be emailed to a***@example.in and that deleting cannot be undone. Nothing is sent until you press **Send the request** → "Almost done: open the link we emailed to a***@example.in within 24 hours to confirm your request." | | |
| 5.12a | As Priya: Settings → Privacy requests → open the new request (Arjun Nair, "Erase their data", received by **Preference page**). | Status **Awaiting confirmation**, Due "Starts when confirmed". A yellow box: "The person has not confirmed this request yet." with **Record identity check** and **Reject**; there is **no** Download or Erase button. History: Received, "Confirmation email sent to the person". | | |
| 5.12b | Back in the private window press **Delete my data** → **Send the request** again. | "You already have an open request of this kind. If it is waiting for your confirmation, we have emailed the link again." Priya still sees **one** request. | | |
| 5.12c | Open the test mailbox http://localhost:8026: the newest message to `arjun.nair@example.in`, "Confirm your request to delete your data". Click **Confirm my request** (use the newest email: asking again made the older link stop working). | A page "Confirm your request" with a **Confirm my request** button; opening it changed nothing yet. Press it → "Thank you. Your request to delete your data is confirmed. We act on it within the time the law sets." Reload and press again → "This confirmation link is not valid any more…". | | |
| 5.12d | As Priya, reload the request. | Status **New**, due date = today + 30 days; History adds "Confirmed by the person"; **Erase personal data** and the downloads are now there. (A contact with **no email** gets "Needs identity check" instead: staff call them and use **Record identity check** with a note.) | | |
| 5.13 | Sign in as **Arjun** (Marketer) and as **Sam Agency**: Settings. | No "Privacy requests" tab; opening `/settings/privacy-requests` says they have no access. **Kavya** (Marketing manager) can open it. | | |
| 5.14 | Sign in as **Layla**: Settings → Privacy requests. | Only Desert Bloom's sample requests (Arabic page right-to-left when the language is Arabic); none of Lotus Retail's. | | |

## M01-06 · Lists and dynamic segments

_If you ran other sections out of order, run `pnpm db:reset` first (then the sections this one counts on)._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | As **Priya**: open **Contacts & segments**. | Three tabs above the list: **Contacts · Lists · Segments**. | | |
| 6.2 | Click **Segments**. | Three sample segments: "Hindi speakers with WhatsApp consent", "Recent sign-ups" and "Repeat buyers not in 90 days", each with a number of contacts, a "Left out" number and the consent they need (WhatsApp or Email). | | |
| 6.3 | Open **Repeat buyers not in 90 days**. | The builder: rows read "buy · did · at least 2" and "did not · buy · in the last 90 days" joined by **And**. On the right: the number of contacts, "… left out: no consent for Email" (when some are left out) and a few names. | | |
| 6.4 | **New segment**. Name `Mumbai VIPs`. First row: What to check = **City**, How = **is**, Value = `Mumbai`. | Within a second the count on the right changes to the people in Mumbai with email consent, with the "left out" line for those without. | | |
| 6.5 | **Add condition**: **Tags**, **has any of**, value `vip`. Then switch the top **And / Or** to **Or**. | The count goes down with And (both must match) and up with Or (either matches). The word between the rows changes too. | | |
| 6.6 | Switch back to **And**. **Add group**; in the new group pick **Consent**, **WhatsApp**, **Given**. Then **Remove group**. | The group appears indented with its own And/Or; the count changes; after removing it the count is back. | | |
| 6.7 | Under **Consent**, also tick **WhatsApp**. **Save**. | "Mumbai VIPs saved." The left-out line now says "no consent for Email, WhatsApp"; the page address now ends with the segment's id. | | |
| 6.8 | **View contacts**. | The Contacts tab opens with a chip "In: Mumbai VIPs" and only those people. **Show all contacts** clears it. | | |
| 6.9 | Open one of those contacts, **Consent** → withdraw **WhatsApp**. Wait 5 seconds, reload. | Under **Lists and segments** the segment is gone; the timeline shows "Left segment" for Mumbai VIPs. Back on Segments the count went down by one. | | |
| 6.10 | Click **Lists** → **Showroom VIP guests**. Search a contact name, click **Add**; then **Remove** someone. | "… added." / "… removed."; the count in the title follows. The contact's profile shows the list under **Lists and segments**; **Add to list** there adds them too. | | |
| 6.11 | Back in **Mumbai VIPs**: **Duplicate**, then **Archive** the copy. | A copy "Mumbai VIPs (copy)" opens; after Archive it shows **Archived** and appears under Segments → Show **Archived**. | | |
| 6.12 | Sign in as **Kavya** (Marketing manager): open a segment. | No "Include people without consent" box. As **Priya** it is there; ticking it shows the warning "Use this only for service messages … recorded in the audit log", the left-out line disappears; Save, then Settings → Audit log shows the segment change with "includeNonConsented: true". Untick and save again. | | |
| 6.13 | Sign in as **Rohan** (Viewer): open `/audience/segments` and a segment. | Counts and rules are shown read-only (no Save, no Add); the names in the sample are shortened like "A••• S•••". | | |
| 6.14 | Sign in as **Sam Agency**: Segments. **New segment**. | Only Lotus Home segments are listed (none of the company-wide samples); the Brand box offers only Lotus Home; the sample shows only Lotus Home contacts. Switch to Arabic and Hindi: rows, operators and the left-out line are translated, Arabic rows run right to left; at 390 px each row stacks its boxes. | | |

## M01-07 · Segment from plain words

_Steps marked **(real model)** need `AI_PROVIDER=cerebras` (or anthropic) with a key in `.env`; all others work with the test AI (`AI_PROVIDER=fake`), which knows a few example requests and shows "Test draft (no real AI)" for anything else._

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | As **Priya**: Contacts & segments → **Segments** → **New segment**. | Above the rules, a card **Describe your audience** with a text box (example in grey), a line of examples and **Draft with AI**. | | |
| 7.2 | Click **Draft with AI** with the box empty. | "Describe the audience first." under the box; nothing else happens. | | |
| 7.3 | Type `Dubai customers who bought twice but not in 90 days`, click **Draft with AI**. | After a moment a card **Draft rules · Audience agent** with a confidence chip (e.g. "High confidence 88%"), one sentence about who is in it, "Rules: City is “Dubai” and bought at least 2 times and not bought in the last 90 days", how many contacts would be in it and how many are left out for missing consent; **Accept · Change · Dismiss**. The rule rows below are still the empty starting row. | | |
| 7.4 | Click **Why?** on the card. | The reasons appear (e.g. "City is Dubai."). If no contact lives in Dubai, also "No contacts are in “Dubai” yet: check the spelling." and the confidence is at most 60% (Medium). | | |
| 7.5 | Click **Accept**. | The three rows appear in the builder (City is Dubai; did buy at least 2; did not buy in the last 90 days) and the count on the right follows. The card says "Loaded into the rules below: not saved yet" with **Undo (30 s)** counting down. The Segments list has no new segment. | | |
| 7.6 | Click **Undo** within 30 seconds. | The rows go back to how they were before the draft; "Undone: the rules are back as they were." | | |
| 7.7 | Click **Change** this time. Remove the "did not buy" row, name the segment `Dubai repeat buyers`, **Save**. | The rows load, the first box is focused, "Change what is wrong, then save"; after Save: "Dubai repeat buyers saved." with two rows. | | |
| 7.8 | New segment again; type `Hindi speakers with WhatsApp consent` → **Draft with AI** → **Dismiss**. | The card closes with "Draft dismissed. Your rules were not changed."; the builder is unchanged. Draft again and **Accept**: rows Language is Hindi + WhatsApp consent Given, and under Consent **WhatsApp** is ticked. | | |
| 7.9 | Switch the language to **العربية**, new segment, type `عملاء دبي الذين اشتروا مرتين` → **صياغة بالذكاء الاصطناعي**. Then **हिन्दी** with `दुबई के ग्राहक जिन्होंने दो बार ख़रीदा`. | The card, the sentence and "القواعد: المدينة هي «Dubai» …" are in Arabic, right to left; in Hindi the same in Hindi. Accept loads City + bought at least 2 times. | | |
| 7.10 | Open **WHIN AI** (copilot) and ask `Make a segment of Dubai customers who bought twice`. | The answer has a button that opens **New segment** with the words already in **Describe your audience**; click **Draft with AI** there. | | |
| 7.11 | Sign in as **Rohan** (Viewer) and open a segment. As **Sam Agency**, open **New segment** and draft `Dubai customers who bought twice`. | Rohan sees no **Describe your audience** card. Sam's draft works; the count covers only Lotus Home contacts. | | |
| 7.12 | As **Priya**: Settings → AI & agents → set **Audience agent** to **Suggest only**, draft again. Then set the monthly AI budget to 0.01 and draft. | With "Suggest only" the draft still works (it changes nothing). With the budget used up the card shows the budget message instead. Put the budget back. | | |
| 7.13 | **(real model)** Draft `Everyone with email consent`, then Settings → AI & agents → **Recent runs** → open the run. | A valid draft (Email consent Given). If the model's first try was wrong, the run shows a refused `segments.draft` step whose details name the exact problem (e.g. "for consent use {"type":"consent",…}") followed by a corrected, executed step; at most 6 steps. | | |
| 7.14 | **(real model)** Try your own wording in English, Arabic and Hindi (e.g. `people in Abu Dhabi or Sharjah who opened an email in the last 60 days`). | Rules you can check and edit before saving; parts it could not express are listed under "Not covered by the rules" and the confidence is lower. | | |

## Later M01 stories

_All M01 stories have their sections above._

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Contacts list (phone: cards) | | | | | | | | |
| Contact profile, Consent tab | | | | | | | | |
| Settings → Privacy notices | | | | | | | | |
| Public notice page | | | | | | | | |

## Sign-off

| | |
| --- | --- |
| Tested by | |
| Result | Pending / Passed / Failed |
