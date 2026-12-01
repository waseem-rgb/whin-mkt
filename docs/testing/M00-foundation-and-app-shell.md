# M00 · Foundation and app shell — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |

## Before you start

1. Install Node.js 24 (`node -v`), pnpm 10 (`pnpm -v`) and Docker Desktop, and start Docker Desktop.
2. In the repo folder run `pnpm install` (first time only), then `pnpm start:all`.
3. Open http://localhost:3200 (the WHIN-MKT app) and http://localhost:5180 (the build workspace).

---

## M00-01 · Repository, local environment and build tracker

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Run `pnpm start:all` in a terminal | Prints the web app, API, workspace and test mailbox addresses, then "WHIN-MKT workspace running on http://localhost:5180"; no errors | | |
| 1.2 | Open http://localhost:5180 | Home shows "WHIN-MKT local workspace", progress bar, current module M00, next story M00-02, and 6 tiles | | |
| 1.3 | Open http://localhost:5180/api/health | JSON with `"status":"ok"`, `"app":"whin-mkt-workspace"` and a version | | |
| 1.4 | Click **Build tracker** | 3 figure cards; 18 module cards M00–M17; table of 98 stories; M00-01 shows **Done** | | |
| 1.5 | Click module card **M07** | Table shows only the 8 M07 stories; card is highlighted; click again shows all | | |
| 1.6 | Type `consent` in Search stories | Only stories mentioning consent remain; typing keeps focus in the box | | |
| 1.7 | Choose status **Done** in the filter | Only M00-01 remains | | |
| 1.8 | Click story **M07-06** | Side sheet shows the story, 4 acceptance criteria (AD- sender, 07:00–21:00 …), commands and a link to the hand-test guide; Esc closes it | | |
| 1.9 | Click **Requirements** in the header | Requirements document renders with headings and tables; left list of documents; links to other .md files open in the viewer | | |
| 1.10 | Click **Prototype** | The clickable WHIN-MKT prototype opens; Menu shows all apps | | |
| 1.11 | Press the moon button | Local pages switch to dark; reload keeps dark | | |
| 1.12 | In a second terminal run `pnpm tracker` | Prints "1/98 stories done", one line per module, current module M00 and next story M00-02; `tracker/TRACKER.md` updated | | |
| 1.13 | Run `pnpm story start M01-01` | Refused with "Module gate: finish M00 before starting M01-01" | | |
| 1.14 | Run `pnpm story next` | Shows M00-02 with its acceptance criteria and the start command | | |
| 1.15 | Run `pnpm module review M00` | Refused, listing the M00 stories that are not built yet | | |
| 1.16 | Run `pnpm test` | Ends with "✓ All tests passed." | | |
| 1.17 | Stop with Ctrl+C, set `WORKSPACE_PORT=5190` in `.env`, run `pnpm start:all` again | The workspace runs on http://localhost:5190 (set it back to 5180 afterwards) | | |

## Matrix checks (local pages)

| Check | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- |
| Home | | | | | |
| Build tracker | | | | | |
| Docs viewer | | | | | |
| WHIN-MKT Home and shell | | | | | |
| Menu drawer | | | | | |

## M00-02 · Production stack decision and project skeleton

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | With `pnpm start:all` running, open http://localhost:3200 | Page "WHIN-MKT" with a **System status** card: Web app, API and Database each show a green **Running** chip with a tick icon | | |
| 2.2 | Make the window narrow (phone width, about 390 px) | The card fills the width; nothing is cut off or overlaps | | |
| 2.3 | Open http://localhost:4200/health | `{"status":"ok","app":"whin-mkt-api","checks":{"database":"ok"}}` | | |
| 2.4 | Open http://localhost:3200/api/health | The same answer, through the web app | | |
| 2.5 | Open http://localhost:3200/api/v1/nothing-here | An error answer: `"code":"not_found"`, "We could not find what you asked for." and a `requestId` | | |
| 2.6 | In a second terminal run `docker compose stop postgres`, then reload http://localhost:3200 | **Database** shows a red **Failed** chip; Web app and API still **Running**. Then `docker compose start postgres` and reload: all **Running** again | | |
| 2.7 | Run `pnpm db:migrate` | "Database is up to date." with no errors (running it twice is fine) | | |
| 2.8 | Open http://localhost:8026 | The Mailpit test mailbox opens (empty for now) | | |
| 2.9 | Start WHIN-Finance too (`pnpm start:all` in `~/Projects/whinora-finance`) | Both run at the same time: Finance on :3000, WHIN-MKT on :3200 | | |
| 2.10 | Run `pnpm stop:all` in the WHIN-MKT folder | WHIN-MKT stops; WHIN-Finance (if running) keeps running | | |
| 2.11 | Open `docs/adr/0001-stack.md` in the docs viewer (http://localhost:5180/docs.html) | Status says **Accepted**, with the stack table and the ports table | | |

## M00-03 · WHIN app shell

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Open http://localhost:3200 on a wide screen (1440 px) | Dark navy header: **Menu** pill, the **whin MKT** logo (MKT on the amber box), a centred **Search apps** pill, the Inbox icon and a round avatar **G** (Guest). Below: the navy Home hero "Your marketing, from budget to ROI" and the **Top apps** card | | |
| 3.2 | Click **Menu** | A drawer opens from the start side: search box, **Favourites**, then the groups My work · Plan · Create · Audience · Channels · Automate · Insights · Administration. Apps not built yet say **Coming soon** in their description and cannot be opened (Tab skips them; the arrow keys reach them). Pressing Tab repeatedly stays inside the drawer | | |
| 3.3 | In the drawer type `whats` | Only **WhatsApp, SMS & push** remains. Type `zzz`: "No apps match “zzz”" | | |
| 3.4 | Clear the search; under **My work** click the star next to **Inbox** | Inbox is added to Favourites (top of the drawer and on Home's Top apps). Reload: still there | | |
| 3.4b | In **Favourites** click the star next to **Campaigns** | Campaigns leaves Favourites and Home's Top apps; reload: still gone. Star it again to bring it back | | |
| 3.5 | Press **Esc** | The drawer closes and focus returns to the Menu pill | | |
| 3.6 | Click the **Search apps** pill in the header | The Menu opens with the cursor in its search box | | |
| 3.6b | On Home click the **Campaigns** tile | The Menu opens (Campaigns is not built yet). Typing http://localhost:3200/campaigns in the address bar shows a "not found" page | | |
| 3.7 | Click the Inbox icon | The Inbox page: "Nothing waiting for you" | | |
| 3.8 | Click the avatar **G**, choose **Dark** | The whole app turns dark at once; reload keeps dark. Choose **System**: follows the computer's setting | | |
| 3.9 | In the avatar menu choose **العربية** | Everything mirrors: Menu pill and logo on the right, avatar on the left; the drawer opens from the right | | |
| 3.9b | In the avatar menu choose **हिन्दी** | Menu, app names and Home are in Hindi; WHIN-MKT and app codes (CRM, SMS) stay in Latin letters | | |
| 3.10 | Tablet width (834 px) | The centred search pill is replaced by a search icon (centred in its circle) next to the Inbox icon | | |
| 3.11 | Phone width (390 px) | No Menu pill in the header; a bottom tab bar with **Home**, **Inbox** and **Menu**; nothing hidden under the tab bar when scrolled to the bottom | | |
| 3.12 | On the phone, tap **Menu** in the tab bar | The Menu drawer opens | | |

## M00-06 · Languages: English, Arabic, Hindi

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Open http://localhost:3200 | Top right: a language switch **English · العربية · हिन्दी**, with English pressed | | |
| 6.2 | Click **العربية** | Whole page in Arabic and mirrored: title on the right, switch on the left, status chips on the left of each row; Arabic font | | |
| 6.3 | Reload the page | Still Arabic (the choice is remembered on this device) | | |
| 6.4 | Click **हिन्दी** | Page in Hindi in the Devanagari font; "WHIN-MKT", "API" and currency codes stay in Latin letters | | |
| 6.5 | Look at **Sample figures** in each language | India company: **INR 12,34,567.50** (lakh grouping); UAE company: **AED 1,234,567.50**; the currency code is always shown; digits are 0–9 in every language | | |
| 6.6 | Phone width (390 px) in Arabic and in Hindi | Nothing cut off; the switch wraps under the title | | |
| 6.7 | With **العربية** chosen in the switch (browser still in English), open http://localhost:3200/api/v1/nothing-here | The error message is in Arabic: "لم نعثر على ما طلبته."; choose **हिन्दी** and reload: the message is in Hindi | | |
| 6.8 | Click **English** | Back to English, left to right | | |
| 6.9 | In the browser's developer tools set the cookie `whinmkt-locale` to `xx` and reload | The page shows in English (unknown languages fall back safely) | | |

Note: "language choice saved on the user" is finished in M00-04 (when users exist); until then it is saved on the device.

_Sections for M00-04, M00-05 and M00-07 to M00-10 are added when each story starts._

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
