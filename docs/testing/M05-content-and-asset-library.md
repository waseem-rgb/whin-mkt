# M05 · Content and asset library — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. (A review copy uses its own ports and Mailpit; the addresses below are the main copy's.)

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install` (M05 added the image library sharp; without it `db:reset` fails with "Cannot find package 'sharp'"), then `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all` (leave the window open). Open **http://localhost:3200**.
2. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in the test mailbox **Mailpit** at http://localhost:8026. Use a private window for a second person.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency (Lotus Home and Desert Bloom brands only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
4. Sample data. Lotus Retail: folders **Brand → Logos**, **Campaigns → Diwali 2026 / Republic Day 2027**, **Documents**; 8 sample assets (Lotus Home logos and icon, **Diwali hero banner**, Diya pattern, Lotus Kids logo, Republic Day banner, a PDF brand guide). The Diwali hero banner is attached to the **Diwali offer** campaign. Brand kits: **Lotus Home** (2 versions), **Lotus Kids** (its orange on white is hard to read and was kept on purpose, with a reason). Desert Bloom: a logo, an icon, a Ramadan banner and a brand kit with Arabic and English footers.
5. Have two small files ready on the desktop: a photo from a phone (JPG, with location switched on when it was taken) and any PNG.
6. Write `Pass` or `Fail` (with what you saw) for each step.

## M05-01 · Brand kit

1. Sign in as Arjun. Open **Menu → Content & assets**, then the **Brand kits** tab. Expected: two cards (Lotus Home and Lotus Kids; Desert Bloom belongs to the other company); each shows six colour squares and "Version n · date · Priya Sharma"; Lotus Home says "Colours easy to read", Lotus Kids "1 hard-to-read pair kept on purpose".
2. Open **Lotus Kids**. Expected: Logos (the orange lotus for light backgrounds), Colours with a code in each box, **Contrast check** with three rows: "Body text on the background … Very easy to read (AAA)", "Primary colour on the background 2.80 : 1 … Hard to read (below AA)" with **Keep anyway** ticked and the reason "Brand orange is fixed by the Lotus Kids brand book…", and "Button text on the primary colour … Easy to read (AA)".
3. In **Primary**, type `#1d4ed8`. Expected: the check changes at once: the primary row becomes "Very easy to read (AAA)" and the button-text row becomes "Hard to read (below AA)" with a new **Keep anyway** box (unticked). The preview card on the side turns blue.
4. Click **Save new version**. Expected: a red message "Some colour pairs are hard to read. Change them, or tick “Keep anyway” and say why." Nothing is saved.
5. Change **Button text** to `#ffffff`. Expected: every row is now AA or AAA, no Keep anyway box. Type "Blue test" in **What changed** and click **Save new version**. Expected: "Saved as version 2."; the header says Version 2; **Versions** shows "Version 2 · Colours · Button text, Colours · Primary" with the note "Blue test".
6. In **Versions**, click **Restore** next to Version 1 and confirm. Expected: "Version 1 restored as version 3."; the orange is back with its kept reason; Version 3 says "restored from version 1". Versions 1 and 2 are still listed (nothing is lost).
7. Open the **Email footer and legal text** card, tab **Hindi · main**. Clear the **Unsubscribe line** and type "ऑफ़र बंद करने के लिए जवाब दें", then save. Expected: under the line, in red, "The country rules require an unsubscribe link in promotional email: keep {{unsubscribe_link}} in this line." Put `{{unsubscribe_link}}` back at the end and save: it saves.
8. Tab **Arabic**: fill only **Sender name** and save. Expected: two red lines: Postal address "This field is required." and, under the unsubscribe line, the message that the country rules require an unsubscribe link (a language you start must be complete). Clear the sender name again and save: it saves; **Worth a look** may list missing registrations (a note, not an error).
9. **Fonts**: pick **Georgia** for Headings. (In Arabic and Hindi the list shows the system font as "خط النظام" / "सिस्टम फ़ॉन्ट".) Expected: under it "If missing: Georgia, 'Times New Roman', Times, serif". Save, then look at **Worth a look**: "Georgia has no Hindi letters: Hindi text uses the next font in its list."
10. **Logos → For dark backgrounds → Pick from the library**. Expected: a dialog with images of Lotus Kids and for all brands only (no Lotus Home logos). Pick "Republic Day banner", save. Expected: it shows in the dark box. Open that asset in the library: **Used in** lists "Brand kit · Logo for dark backgrounds · Lotus Kids".
10a. (Fix round 1) As Priya put "Republic Day banner" (company-wide) as **Lotus Home**'s dark logo and save. Sign in as Sam Agency (Lotus Retail), open Lotus Home's kit. Expected: the dark box says "A company-wide logo set by your company (kept when you save)". Change a colour (tick Keep anyway if asked) and save: it saves, and as Priya the dark logo is still the Republic Day banner. In **Versions**, Sam's **Restore** of the version with that logo keeps it.
10b. (Fix round 1) As Priya archive "Republic Day banner" in the library, then on Lotus Home's kit **Restore** a version that uses it. Expected: refused with "This version uses a logo that has been archived, deleted or moved to another brand since, so it was not restored…"; nothing is saved. Restore the asset afterwards (library → Status Archived → Restore) and put the kit back as it was.
11. **Preview** card: pick **Arabic** as preview language. Expected: the card turns right-to-left and says "The Hindi footer is shown: there is none in this language." (if you left Arabic empty); the unsubscribe link shows as the underlined word "Unsubscribe" (in the footer's language words around it).
12. **Brand voice** card: Expected: a short line about the voice (or "No brand voice yet: the company default applies.") and **Open the brand voice**, which opens Settings → Brand voice (the voice is linked, not copied).
13. Sign in as Rohan (Viewer) and open Lotus Kids' kit. Expected: "You can read this brand kit…", no Save or Restore buttons, every field locked.
14. Sign in as Sam Agency, switch to Lotus Retail. Expected: **Brand kits** shows only Lotus Home; Sam can change and save it; opening Lotus Kids' address (copy it from step 2) shows "Not found".
15. Switch the language to **العربية**, then **हिंदी**, on the Lotus Kids kit. Expected: every word translated, the page mirrored in Arabic, the levels read "صعب القراءة (أقل من AA)" / "पढ़ने में मुश्किल (AA से कम)".
16. As Priya, open **Settings → Audit log**, filter record type brand kit. Expected: each save and the restore is listed with who did it; the kept pair shows its reason ("contrastKept … — Brand orange …").

## M05-02 · Asset library

1. Sign in as Arjun. Open **Menu → Content & assets**. Expected: **Asset library** with folders on the side (All assets, Not in a folder, Brand › Logos, Campaigns › Diwali 2026 / Republic Day 2027, Documents, each with a count) and 8 tiles, each with a picture (the PDF with a file icon), size, brand and "Used in n" where used.
2. Type `diwali` in **Search assets**. Expected: the Diwali hero banner and the Diya pattern (found by tag). Clear it; choose **Type → Document**: only "Lotus brand guide". Choose **Brand → All brands**: only the company-wide assets.
3. Click the folder **Campaigns**. Expected: the assets of Campaigns and its sub-folders (Diwali 2026 and Republic Day 2027).
4. With **Campaigns** selected click **New folder**, name it "Week 1", Save. Expected: "Folder added." and "Week 1" under Campaigns. Select **Campaigns** again and click **Move**: the "Inside" list offers only places outside Campaigns (never Campaigns itself or its sub-folders).
5. Click **Upload**, choose your phone photo, brand **Lotus Home**, folder **Week 1**, tags `test, shop front`, **Upload**. Expected: the asset page opens: "Sizes for each channel" lists Original (details removed), Thumbnail, Email (600 px wide), WhatsApp (800 × 418), Social square (1080 × 1080), Social story (1080 × 1920), Link preview (1200 × 630), each with **Download**; tags show `test, shop-front`.
6. Download **Original (details removed)** and open it in Preview → Tools → Show Inspector. Expected: no GPS / location and no camera details (the picture itself is full size).
7. Try to upload a text file renamed to `fake.png`. Expected: "This file type is not accepted. Upload a PNG, JPG, WebP, GIF or SVG image, a PDF or an MP4 video." Then an SVG that contains `<script>` (ask the team for `unsafe.svg`, or save `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>` as a file): "This SVG contains scripts, event handlers, links to other files or parts that cannot be checked…, so it was refused…". (Fix round 1) The same answer for an SVG that hides the script behind a prefix — save `<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>` — and for one with a CSS escape: `<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5" style="fill:u\72l(https://evil.example/a)"/></svg>`.
7a. (Fix round 1) Upload a very large picture (more than 40 megapixels, e.g. 9000 × 9000 pixels, ask the team for `bomb.png`). Expected: "This file is too large… (and images up to 40 megapixels)", not "could not be read". A file over 15 MB answers the same "too large" message.
8. On your new asset, under **Alt text** click **Suggest alt text with AI**. Expected: an AI chip "Alt text · Content agent" with English, Arabic and Hindi texts, "Medium confidence" and **Why** (From the asset's name…), with **Accept**, **Change**, **Dismiss**.
9. Click **Change**, edit the English text, **Save these texts**. Expected: the three alt text boxes below show the texts; "Undo (30 s)" appears; click it: the boxes are empty again. Suggest again and **Dismiss**: "Suggestion dismissed."
10. As Priya open **Settings → AI & agents**, switch the **Content agent** off. As Arjun click **Suggest alt text with AI** again. Expected: a red message that the agent is switched off. Switch it back on.
11. Open **Diwali hero banner**. Expected: **Used in** shows "Campaign · Diwali offer" (a link); **Delete** is greyed out with "This asset is used, so it cannot be deleted. Archive it instead…". Click **Archive**: status becomes Archived; it disappears from the library unless **Status → Archived** is chosen. **Restore** it.
12. Open **Campaigns → Diwali offer → Assets**. Expected: the Diwali hero banner tile. Click **Add from the library**: only Lotus Home and all-brands assets that are not attached yet are offered; pick **Diya pattern**: "“Diya pattern” added to this campaign.". Open Diya pattern: **Used in** shows Diwali offer. Back on the tab click **Remove** under it.
13. Open your uploaded asset (now unused) and click **Delete**, confirm. Expected: "Deleted." and back to the library; it is gone.
14. Sign in as Rohan (Viewer). Expected: the library and asset pages open, **Download** works, but no Upload, no folder buttons, no Archive or Delete, no AI button; the campaign Assets tab has no Add or Remove.
15. Sign in as Sam Agency (Lotus Retail). Expected: only Lotus Home assets are listed (no Republic Day banner, no PDF, no Lotus Kids logo); Upload requires a brand (only Lotus Home offered); **New folder** is offered but not Rename, Move or Delete. As Layla (Desert Bloom): only Desert Bloom's three assets.
16. Phone width (390 px) and Arabic: the folders card sits above the tiles, the layout is mirrored, nothing needs sideways scrolling; light and dark both readable.

## M05-03 · Templates per channel and language

1. Sign in as Arjun (Marketer). Open **Content & assets → Templates**. Expected: four Lotus Home templates as cards with a small preview of the message: "Republic Day sale email (EN)" **Awaiting approval**, "Holi WhatsApp (EN)" **Draft**, "Diwali reminder SMS (HI)" **Rejected**, "Diwali WhatsApp greeting (EN)" **Approved**. Each card shows the channel and language.
2. Choose **Channel → SMS**. Expected: only "Diwali reminder SMS (HI)". Clear it, choose **Status → Approved**: only the Diwali WhatsApp greeting. Clear it and type `gujiya` in the search: only "Holi WhatsApp (EN)" (search looks in the message text too).
3. Click **Starters**. Expected: read-only starters for India's seasons (Diwali, Holi, Independence Day, Republic Day, Eid al-Fitr, Back to school) in English and Hindi, each with a lock chip "Starter". **Season → Diwali** shows only Diwali starters.
4. Click the starter "Diwali · SMS" in Hindi. Expected: a side panel with the preview as an SMS bubble from Lotus Home ("…ऑफ़र बंद करने के लिए STOP भेजें।"), the line "Content checks: All checks passed" and **Use this starter**. Click it. Expected: "… was added to your templates as a Draft" and the editor opens on the copy (version 1, Draft).
5. In the editor, click in **Message** and then on the `{{first_name}}` chip. Expected: `{{first_name}}` appears where the cursor was, the preview on the right updates within a second with "अनन्या" (the Hindi sample contact — never a real contact), and the counter under the field changes.
6. Type `{{coupon}}` into the message. Expected: under **Content checks** a red "Fix" line says the variable is not in the list. Replace it with `{{offer_code|FEST}}`. Expected: the line goes away; the preview shows FEST20.
7. Delete the words "STOP भेजें" (the opt-out). Expected: a red "Blocks saving" line asks for the opt-out text; **Save** answers "The content checks found something that must be fixed first…". Put the words back and **Save**. Expected: "Saved as version 2 (a Draft)."; **Versions** lists 2 and 1.
8. Under the preview, read the SMS line. Expected: "122 characters · Unicode (UCS-2) · 2 part(s) of up to 67" (the Hindi starter is longer than one 70-character part). Paste a long text until it says 3 parts. Expected: a yellow warning "This SMS goes out in 3 parts…". Undo the change.
9. Open "Holi WhatsApp (EN)". Expected: the preview as a WhatsApp chat bubble with the header, the body, the footer and two buttons ("Shop for Holi", "Stop offers"); below it "Sent to Meta with numbered placeholders: {{1}} → {{first_name}}…". Remove the "Stop offers" button. Expected: a yellow warning that Meta recommends a "Stop offers" quick reply (saving is still allowed). Don't save.
10. Click **New template**, name it "Test push", Brand Lotus Home, Channel Push, Language Arabic, **Continue**. Type a title and message in Arabic. Expected: the fields and the preview run right to left; the preview shows the sample name "سارة" for `{{first_name}}`. **Create template**. Expected: the editor of the new Draft.
11. On any template click **Duplicate**. Expected: "… (copy)" opens as version 1, Draft.
12. Sign in as Rohan (Viewer). Expected: Templates and every template open read-only: no New template, no Save, no Submit, no variable chips; comments can be read but not written.
13. Sign in as Sam Agency (Lotus Retail). Expected: only Lotus Home templates. As Layla (Desert Bloom, Arabic): one template "رمضان كريم · واتساب" (Draft); **Starters** shows the UAE's seasons (Ramadan, Eid al-Fitr, National Day, Summer, Back to school) in English and Arabic; the UAE SMS starters end with "للإلغاء أرسل B إلى 7726".
14. Phone width (390 px) and Arabic: the cards stack, the editor puts the preview under the fields, nothing needs sideways scrolling; light and dark both readable.

## M05-04 · Approval workflow for content

1. As Arjun open "Holi WhatsApp (EN)" and click **Submit for approval**. Expected: "Sent for approval. It waits in the Inbox."; the status chip says **Awaiting approval**; the fields are locked ("It cannot be changed while it waits. Withdraw it to change it.").
2. Open the **Inbox** as Arjun (**Raised by me**). Expected: the request "Holi WhatsApp (EN) · v1"; opening it shows "You raised this request, so someone else decides it." and no Approve button.
3. Sign in as Kavya (Marketing manager, `manager@lotusretail.test`). Open the **Inbox**. Expected: "Republic Day sale email (EN) · v1" and "Holi WhatsApp (EN) · v1" wait for her. Open the Republic Day one. Expected: **The content** card with the email (inbox line with subject and preheader, then the branded email with the Lotus Home logo, the text with "Dear Sam," and the footer with the unsubscribe link), **Content checks** "All checks passed", and "No version was approved before: this is the first."
4. Click **Reject**, then **Reject** in the dialog without writing anything. Expected: "Say why it is rejected." — nothing is rejected. Write "Mention the store opening hours" and **Reject**. Expected: the request is Rejected; the template shows **Rejected** with "Rejected by Kavya Nair: Mention the store opening hours", and **Details** shows who and when.
5. Open the Holi request and **Approve**. Expected: the template shows **Approved**, "Approved by Kavya Nair" with the time.
6. As Arjun edit the approved Holi template (change one word) and **Save**. Expected: version 2, **Draft**, and the note "Version 1 stays approved and in use until this Draft is approved." Submit it. As Kavya open the request. Expected: "Changed since version 1 (approved)" with the old and new text side by side.
7. As Arjun open the template while it waits and click **Withdraw**, confirm. Expected: "Withdrawn. It is a Draft again."; in Kavya's Inbox the request shows **Withdrawn**.
8. Comments: on "Diwali reminder SMS (HI)" Expected: Kavya's comment and Arjun's reply under it (a thread). As Arjun write a comment and **Send comment**. Expected: it appears with **Change**; change the text within 5 minutes and **Save comment**: it shows "changed". Come back after 5 minutes and reload the page: the **Change** button is gone (the text is fixed).
9. "Diwali WhatsApp greeting (EN)" → **Used in**. Expected: "Diwali offer · Diwali offer broadcast" with "Version 1 · Approved".
10. Scheduling only approved content: as Kavya create a campaign (any dates in January, channel WhatsApp, a list) with a WhatsApp activity in Draft. Open the Holi template (version 2 Draft) → **Use in a campaign**, pick that activity and **Version 2 · Draft**, **Use it here**. Then on the campaign set the activity's status to **Scheduled**. Expected: refused with "Only approved content can be scheduled. Get the template version approved first, or choose an approved version." **Submit** on the campaign is refused with the same message.
11. As Priya (Owner) open **Templates** and untick **Only approved content can be scheduled**. Expected: "Content can now be scheduled without approval."; the activity can now be Scheduled. Set the activity to **Scheduled** while the setting is off, then tick it again (it is on by default). Expected (fix round 1): under the setting a yellow box "Already scheduled with content that is not approved (1)." naming the campaign · activity and "Holi WhatsApp (EN) version 2, not approved"; on the campaign's **Activities** tab the activity shows a yellow "Content not approved" chip next to Scheduled. Nothing was changed automatically. Set the activity back to **Draft**: the box disappears after a reload. As Arjun the setting is shown as a sentence, not a checkbox.
12. As Priya open **Settings → Audit log**. Expected: entries for the template's submit, reject and approve (by Kavya), the comment and its change, the usage link and the setting change.
12a. (Fix round 1) Category is fixed after approval: open "Diwali WhatsApp greeting (EN)" (Approved) as Arjun. Expected: **Category** is locked with "The category is fixed: a version of this template was approved for it. Duplicate the template to use another category." On a template that was never approved the category can still change (a new Draft version).
12b. (Fix round 1) Sent back and resubmitted: as Arjun submit a Draft template; as Kavya open the request and **Send back** with a comment. As Arjun change the template, save and **Submit for approval** from its page. Expected: in the Inbox the old request now shows **Withdrawn** and a new one waits for Kavya (nothing is left "Sent back").
13. As Sam Agency: comment on and submit a Lotus Home template; no Approve button in the Inbox (Agency never approves). As Rohan (Viewer): no Submit, Withdraw or comment box.
14. Arabic and phone width: the Inbox content review (preview, checks, changes) mirrors and fits at 390 px.

## M05-05 · Content agent drafts

With the local test AI (this copy uses the fake provider, no real AI) every draft is a **fixed sample text** per channel and language ("Something new for you at Lotus Home…"); it does not use your brief's words. That is expected: these steps test the flow, the checks and the safety rules, not the writing. See step 15 to try a real model.

1. As Arjun open **Content → Templates**. Expected: next to **New template** a **Draft with AI** button. As Rohan (Viewer) the button is not there, and opening http://localhost:3200/content/templates/draft says you have no access.
2. As Arjun click **Draft with AI**. Expected: a form with Brand, Channel, Category, the languages (your own is ticked), Goal, Audience, Offer, Key points, Tone notes, an optional name, and the note that customers' personal details are hidden before anything reaches the AI.
3. Click **Write drafts** with an empty Goal. Expected: "Say what the message should achieve." and nothing happens. Untick every language and try again with a goal: "Choose at least one language."
4. Brand **Lotus Home**, Channel **SMS**, tick **English**, **Arabic** and **Hindi**, Goal "Bring back last year's Diwali buyers", Offer "Code FEST20", then **Write drafts**. Expected: "The Content agent is writing and checking your drafts…", then three cards, one per language, each titled "AI draft · English / Arabic / Hindi" with a confidence (e.g. High confidence 86 %), **Draft** and **AI draft** chips, the SMS preview in that language (Arabic right to left), and "All checks passed". Every SMS ends with an opt-out line: English "Reply STOP to opt out.", Hindi "ऑप्ट-आउट के लिए STOP भेजें।", Arabic "للإلغاء أرسل STOP.".
5. On the Arabic card click **Why?**. Expected: short reasons in Arabic. Click **Run log**. Expected: a side sheet with the steps: model steps, `templates.draft` **Done**, and `templates.saveDraft` **Done** (the save).
6. On the English card click **Keep this draft**. Expected: "Kept as your draft…" and the card shows **Kept as your draft**. On the Hindi card click **Dismiss**. Expected: "Dismissed: this draft was archived." — it no longer appears in Templates.
7. On the Arabic card click **Change**. Expected: the template editor opens; the status is **Draft**, an **AI draft** chip, and the box "Written by the Content agent" with its confidence, **Keep this draft / Change / Dismiss** and **Run log**. Change a word and **Save**: version 2 (written by you, no AI box), then **Submit for approval** works exactly as in M05-04. Nothing was ever approved or submitted by the AI.
8. Back on **Templates**. Expected: the new drafts show **Draft** and **AI draft**. The dismissed Hindi draft cannot be used in a campaign (it is archived).
8a. (Fix round 1) Personal data in a brief: draft an SMS with Goal "Win back Ananya Iyer (ananya.iyer@example.com, +91 98450 12345)". Open the draft as Rohan (Viewer). Expected: wherever the brief shows, it reads "Win back A*** I*** (a***@example.com, ***45" — no full name, email or phone. Rohan and Sam see no **Run log** button (only Arjun, who ran it, and Priya do).
9. Other channels (wait a minute after the steps above: one person may draft at most 10 languages a minute, else "too many AI requests"): draft one **Email**, one **WhatsApp**, one **Social post** and one **Landing page** for Lotus Home in English. Expected: each preview has the channel's own fields (email subject and preheader with the brand footer; WhatsApp header, body, footer and a **Stop offers** quick reply; social post without any personal variable; landing page headline and text) and "All checks passed".
10. Correction by the agent: draft an SMS with Key points "test recovery". Expected: the draft is saved normally; its **Run log** shows `templates.draft` **Refused** (it used an unknown variable `{{customer_name}}` and the claim "guaranteed") and then **Done** — the agent fixed it after being told exactly what was wrong.
11. Wrong language: draft a **Social post** in **Hindi** only with Tone notes "test wrong language". Expected: a Hindi draft is saved; the run log shows a first **Refused** (it was in English), then **Done**.
12. UAE opt-out: as Layla (Desert Bloom) draft an **SMS** in Arabic, English and Hindi. Expected: every draft ends with the UAE opt-out using **7726** ("للإلغاء أرسل B إلى 7726", "To stop, send B to 7726", "रोकने के लिए B लिखकर 7726 पर भेजें।").
13. Limits: as Priya open **Settings → AI & agents**, set the Content agent's **actions a day** to 1, then as Arjun draft. Expected: "…daily limit…" (agent_daily_cap) and no AI is called (today's earlier drafts already used more than one action; to see one draft succeed first, set the limit to today's count + 1). Switch the Content agent **off**: drafting says the agent is switched off. Put both back (on, 20).
14. Who may draft: Sam Agency (switched to Lotus Retail) sees only **Lotus Home** in the Brand list and can draft for it. Priya → **Settings → Audit log**: the template "… · v1" was **created by "Content agent" for Arjun Mehta** with the run, and the Keep / Dismiss decisions are listed.
15. Arabic and phone width: switch to Arabic and 390 px: the form and the result cards mirror and fit, buttons are full width.

**Trying a real model (owner only, costs a little):** in the main copy's `.env` set `AI_PROVIDER=cerebras` with your Cerebras key (and, for local trials only, `AI_RESIDENCY_DEV_ALLOW=on`), restart with `pnpm start:all`, and repeat steps 4, 9 and 12 with your own brief: the drafts then follow your brief and brand voice. To score the agent on the golden cases run `pnpm --filter @whin-mkt/api eval:live --agents content` (shows the estimated cost) and then the same with `--yes` (6 template-draft cases were added to the content set).

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Asset library | | | | | | | | |
| Asset page with AI chip | | | | | | | | |
| Draft with AI (form and result cards) | | | | | | | | |
| Template editor AI draft chip and run log | | | | | | | | |
| Brand kit page | | | | | | | | |
| Campaign Assets tab | | | | | | | | |
