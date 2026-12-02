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

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all` (leave the window open). Open **http://localhost:3200**.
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
8. Tab **Arabic**: fill only **Sender name** and save. Expected: Postal address shows "This field is required." (a language you start must be complete). Clear the sender name again and save: it saves; **Worth a look** may list missing registrations (a note, not an error).
9. **Fonts**: pick **Georgia** for Headings. Expected: under it "If missing: Georgia, 'Times New Roman', Times, serif". Save, then look at **Worth a look**: "Georgia has no Hindi letters: Hindi text uses the next font in its list."
10. **Logos → For dark backgrounds → Pick from the library**. Expected: a dialog with images of Lotus Kids and for all brands only (no Lotus Home logos). Pick "Republic Day banner", save. Expected: it shows in the dark box. Open that asset in the library: **Used in** lists "Brand kit · Logo for dark backgrounds · Lotus Kids".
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
7. Try to upload a text file renamed to `fake.png`. Expected: "This file type is not accepted. Upload a PNG, JPG, WebP, GIF or SVG image, a PDF or an MP4 video." Then an SVG that contains `<script>` (ask the team for `unsafe.svg`, or save `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>` as a file): "This SVG contains scripts, event handlers or links to other files, so it was refused…".
8. On your new asset, under **Alt text** click **Suggest alt text with AI**. Expected: an AI chip "Alt text · Content agent" with English, Arabic and Hindi texts, "Medium confidence" and **Why** (From the asset's name…), with **Accept**, **Change**, **Dismiss**.
9. Click **Change**, edit the English text, **Save these texts**. Expected: the three alt text boxes below show the texts; "Undo (30 s)" appears; click it: the boxes are empty again. Suggest again and **Dismiss**: "Suggestion dismissed."
10. As Priya open **Settings → AI & agents**, switch the **Content agent** off. As Arjun click **Suggest alt text with AI** again. Expected: a red message that the agent is switched off. Switch it back on.
11. Open **Diwali hero banner**. Expected: **Used in** shows "Campaign · Diwali offer" (a link); **Delete** is greyed out with "This asset is used, so it cannot be deleted. Archive it instead…". Click **Archive**: status becomes Archived; it disappears from the library unless **Status → Archived** is chosen. **Restore** it.
12. Open **Campaigns → Diwali offer → Assets**. Expected: the Diwali hero banner tile. Click **Add from the library**: only Lotus Home and all-brands assets that are not attached yet are offered; pick **Diya pattern**: "“Diya pattern” added to this campaign.". Open Diya pattern: **Used in** shows Diwali offer. Back on the tab click **Remove** under it.
13. Open your uploaded asset (now unused) and click **Delete**, confirm. Expected: "Deleted." and back to the library; it is gone.
14. Sign in as Rohan (Viewer). Expected: the library and asset pages open, **Download** works, but no Upload, no folder buttons, no Archive or Delete, no AI button; the campaign Assets tab has no Add or Remove.
15. Sign in as Sam Agency (Lotus Retail). Expected: only Lotus Home assets are listed (no Republic Day banner, no PDF, no Lotus Kids logo); Upload requires a brand (only Lotus Home offered); **New folder** is offered but not Rename, Move or Delete. As Layla (Desert Bloom): only Desert Bloom's three assets.
16. Phone width (390 px) and Arabic: the folders card sits above the tiles, the layout is mirrored, nothing needs sideways scrolling; light and dark both readable.

## Later M05 stories

_Sections for M05-03 (templates per channel and language), M05-04 (content approval) and M05-05 (Content agent drafts) are added when those stories are built._

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Asset library | | | | | | | | |
| Asset page with AI chip | | | | | | | | |
| Brand kit page | | | | | | | | |
| Campaign Assets tab | | | | | | | | |
