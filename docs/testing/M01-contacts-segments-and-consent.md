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
3. Run `pnpm start:all` and leave the window open until it says "WHIN-MKT workspace running on http://localhost:5180".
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
| 3.12 | Sign in as **Sam Agency** at Lotus Retail. Open Contacts. | Only contacts of **Lotus Home** are listed (fewer than Priya sees). Add contact offers only the Lotus Home brand. | | |
| 3.13 | As **Layla** (Desert Bloom), open Contacts. | Only Desert Bloom's 25 contacts with Gulf names and `+971` numbers; none of Lotus Retail's. Some show "WhatsApp: Objected" (red). | | |
| 3.14 | Switch the language to **العربية**, open a contact → Consent. Then to **हिन्दी**. | The page is right-to-left in Arabic; purposes, statuses and buttons are in Arabic, then in Hindi. Emails and phones stay left-to-right. | | |

## M01-04 · Privacy notices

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

## Later M01 stories

_Sections for M01-02 (import), M01-05 (data subject rights), M01-06 (preference centre) and the segment stories are added when they are built._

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
