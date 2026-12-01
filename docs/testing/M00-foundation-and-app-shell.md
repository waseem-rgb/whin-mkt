# M00 · Foundation and app shell — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. Do the sections in the order below (each one needs what the earlier ones set up). Step numbers (e.g. 4.3) match the stories, so they are not in number order.

1. **Docker Desktop** is installed and running (whale icon in the menu bar). Node.js 24 and pnpm 10 are installed (in Terminal, `node -v` and `pnpm -v` print a version).
2. Open the **Terminal** app and go to the repo folder: `cd ~/Projects/whinora-marketing/whin-mkt`. Every "run …" below means: type it in this Terminal window and press Enter.
3. Run `pnpm install` (only needed the first time, or after an update).
4. Run `pnpm db:reset` → it ends with "Database whinmkt is fresh: sample companies, people and Inbox requests are back." This throws away anything earlier test rounds changed and puts back the sample data the steps count on (4 Inbox requests waiting, the agency on Lotus Home only, no Neha yet). It only ever touches WHIN-MKT's own local test database. If it says it cannot reach the database, run `pnpm start:all` once, stop it with Ctrl+C, then run `pnpm db:reset` again. Repeat this step whenever you want to start the whole guide again.
5. Run `pnpm start:all` (the first time it creates the `.env` settings file by itself; you do not need to edit it). Wait for "WHIN-MKT workspace running on http://localhost:5180" and leave this window open. Use a **second** Terminal window (⌘N, then `cd ~/Projects/whinora-marketing/whin-mkt`) for steps that run commands.
6. **Signing in.** Every app page asks you to sign in. All sample people use the password `Whin-Mkt-Local-2026`. After the password WHIN-MKT emails a 6-digit code: open the test mailbox http://localhost:8026, click the newest message to that address — the code is in the subject ("Your WHIN-MKT sign-in code: 123456"). It works once, for 10 minutes.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner of Lotus Retail Pvt Ltd (India, INR, brands Lotus Home and Lotus Kids) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager at Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer at Lotus Retail (reads settings, cannot change them) |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer at Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency in both companies (Desert Bloom, and Lotus Home only at Lotus Retail) |
   | Layla Haddad | `owner@desertbloom.test` | Owner of Desert Bloom Trading LLC (UAE mainland, AED, brand Desert Bloom) |

   New companies can also be created at http://localhost:3200/sign-up (M00-11); the sample people above are not changed by it.

   To switch person: avatar (round initials, top right) → **Sign out**, then sign in as the other person. A **private window** (⇧⌘N in Chrome) lets you be signed in as a second person at the same time.
7. **Window widths.** "Phone width (390 px)" or "tablet (834 px)": make the browser window narrow, or in Chrome use View → Developer → Developer Tools, then the phone/tablet icon at its top left and pick a size (this is the only place the guide uses the developer tools; close them afterwards).
8. **Reporting a problem.** In the step's **Result** column write `Fail`, and in **Notes** what you saw (the exact message), which person, language and width. A screenshot (⇧⌘4) helps: save it with the step number in its name (e.g. `4.3.png`). Then carry on with the next step. Write `Pass` when the result matches exactly.

---

## M00-01 · Repository, local environment and build tracker

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Look at the Terminal window where `pnpm start:all` runs | It printed the web app, API, workspace and test mailbox addresses, then "WHIN-MKT workspace running on http://localhost:5180"; no errors | | |
| 1.2 | Open http://localhost:5180 | Home shows "WHIN-MKT local workspace", a progress bar at **10 %**, "Current module: M00 · Foundation and app shell — In review", and 6 tiles | | |
| 1.3 | Open http://localhost:5180/api/health | A short text answer with `"status":"ok"`, `"app":"whin-mkt-workspace"` and a version | | |
| 1.4 | Click **Build tracker** | 3 figure cards; 18 module cards M00–M17; a table of 98 stories; M00-01 to M00-10 show **Done** | | |
| 1.5 | Click module card **M07** | The table shows only the 8 M07 stories; the card is highlighted; click it again: all stories | | |
| 1.6 | Type `consent` in **Search stories** | Only stories mentioning consent remain; the cursor stays in the box while you type | | |
| 1.7 | Clear the search; choose status **Done** in the filter | Only the 10 M00 stories (M00-01 … M00-10) remain | | |
| 1.8 | Click story **M07-06** | A side sheet shows the story, 4 acceptance criteria (AD- sender, promotional window from the country pack …), commands and a link to the hand-test guide; **Esc** closes it | | |
| 1.9 | Click **Requirements** in the header | The requirements document shows with headings and tables; a list of documents on the left; links to other documents open in the same viewer | | |
| 1.10 | Click **Prototype** | The clickable WHIN-MKT prototype opens; its Menu shows all apps | | |
| 1.11 | Press the moon button | The local pages turn dark; reload: still dark. Press it again for light | | |
| 1.12 | In the second Terminal window run `pnpm tracker` | Prints "WHIN-MKT · 10/98 stories done (10%)", one line per module (M00 In review 10/10) and "Current module: M00 …" | | |
| 1.13 | Run `pnpm story start M01-01` | Refused: M00 is not finished yet (the module gate) | | |
| 1.14 | Run `pnpm story next` | "All stories in M00 are built…" | | |
| 1.16 | Run `pnpm test` (takes a few minutes) | Ends with "✓ All tests passed." | | |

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
| 2.1 | Open http://localhost:3200 and sign in as Priya Sharma (Before you start, item 6). On Home scroll down to the **System status** card | Web app, API and Database each show a green **Running** chip with a tick icon | | |
| 2.2 | Make the window narrow (phone width, 390 px) | The card fills the width; nothing is cut off or overlaps. Make the window wide again | | |
| 2.3 | Open http://localhost:4200/health | A short text answer: `{"status":"ok","app":"whin-mkt-api","checks":{"database":"ok"}}` | | |
| 2.4 | Open http://localhost:3200/api/health | The same answer, through the web app | | |
| 2.5 | Open http://localhost:3200/api/v1/nothing-here | A text answer with `"code":"not_found"`, "We could not find what you asked for." and a `requestId` | | |
| 2.7 | In the second Terminal window run `pnpm db:migrate` | "Database is up to date." with no errors (running it twice is fine) | | |
| 2.8 | Open http://localhost:8026 | The Mailpit test mailbox opens (it lists the sign-in code emails) | | |
| 2.9 | (Optional, only if WHIN-Finance is installed) Start WHIN-Finance too: in a third Terminal window `cd ~/Projects/whinora-finance` and `pnpm start:all` | Both run at the same time: Finance on http://localhost:3000, WHIN-MKT on http://localhost:3200 | | |
| 2.11 | Open the docs viewer http://localhost:5180/docs.html and choose `docs/adr/0001-stack.md` | Status says **Accepted**, with the stack table and the ports table | | |

## M00-04 · Company, brand and user sign-in

Use a wide window unless a step says otherwise. Codes: see "Before you start" (test mailbox http://localhost:8026).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | In a private window open http://localhost:3200/settings/brands | You land on **Sign in** (address `/sign-in?next=%2Fsettings%2Fbrands`): a blue panel with "Your marketing, from budget to ROI" on the start side, a card with Email and Password, the language switch on top. A browser set to Arabic first opens it in Arabic | | |
| 4.2 | Click **Continue** with both fields empty; then enter `owner@lotusretail.test` and the password `wrong-password`, click **Continue** | First "This field is required." under both fields. Then a red message "The email or password is not right."; no email arrives in the test mailbox | | |
| 4.3 | Enter the right password `Whin-Mkt-Local-2026`, click **Continue** | The **Enter your code** page: "We emailed you a 6-digit code."; "Send a new code in 30 s" counts down. The test mailbox has "Your WHIN-MKT sign-in code: ……" to owner@lotusretail.test | | |
| 4.4 | Type `000000` and click **Sign in**; then type the code from the email and click **Sign in** | First: "This code is not right…". Then you are signed in and land on **Settings → Brands** (the page you asked for). Using the same code again later (sign out, sign in, enter the old code) is refused | | |
| 4.5 | Click the avatar **PS** | The menu shows **Priya Sharma**, owner@lotusretail.test, **Owner · Lotus Retail**, theme, language and **Sign out** | | |
| 4.6 | In the avatar menu choose **العربية**; then sign in as the same person in another browser | The app turns Arabic, right to left. The other browser also opens in Arabic after sign-in (the language is saved on the person). http://localhost:3200/api/v1/companies/x answers in Arabic ("لم نعثر على ما طلبته."). Switch back to **English** | | |
| 4.7 | Menu → **Administration → Settings** | Settings opens on **Company**: Legal name "Lotus Retail Pvt Ltd", Display name "Lotus Retail", Country **India** (locked), Currency **INR · Indian rupee**, Fiscal year starts in **April**, Time zone **Asia/Kolkata**, Number format **Lakh and crore (12,34,567.00)**; a **Sign-in** card says WHINERP sign-in comes later | | |
| 4.8 | Empty **Display name**, click **Save**; then type `Lotus Retail India`, click **Save** | First "This field is required."; then a green "Company settings saved." Reload: the new name stays; the avatar menu shows "Owner · Lotus Retail India". Set it back to `Lotus Retail` | | |
| 4.9 | **Brands** tab → **Add brand**, name `Lotus Garden`, default language **हिन्दी**, **Add brand** | "Lotus Garden added."; it is in the list as **Active**. Adding `lotus garden` again says "Another brand already has this name." | | |
| 4.10 | Row menu (⋯) of Lotus Garden → **Rename** to `Lotus Outdoor`; then ⋯ → **Archive** → confirm | Renamed; then the chip shows **Archived** and ⋯ offers **Restore** | | |
| 4.11 | Sign out; sign in as `owner@desertbloom.test` (UAE) → Settings | Company shows Country **United Arab Emirates**, **AED**, **January**, **Asia/Dubai**, **Jurisdiction: Mainland** (choices Mainland, DIFC, ADGM). Brands: **Desert Bloom** only, and its ⋯ **Archive** is greyed with "The last active brand cannot be archived." | | |
| 4.12 | Sign in again as `owner@lotusretail.test` → **Users** tab → **Invite**: email `neha@lotusretail.test`, role **Marketer**, **Send invitation** | "Invitation sent to neha@lotusretail.test."; it shows under **Invitations** as **Pending** with a date 7 days ahead; ⋯ offers **Resend** and **Cancel invitation**. The test mailbox has "Priya Sharma invited you to Lotus Retail on WHIN-MKT" | | |
| 4.13 | Copy the email's **Accept invitation** link into a new private window | "Join your team — You are invited to Lotus Retail as Marketer", the email locked. Enter name `Neha Rao`, a 10+ character password twice, **Join** → the sign-in page says "You have joined Lotus Retail. Sign in to continue." with the email filled in. Sign in (with the emailed code): Settings → Users lists **Neha Rao (you)**, **Marketer**, and shows "Your role can read these settings but not change them." with no Invite button; on **Company** every field is read-only with no Save button. Opening the same link again says "This invitation has already been used." | | |
| 4.14 | Sign in as `agency@example.test`, open the avatar menu | **Agency · Desert Bloom** and a **Switch company** list: Desert Bloom (Current) and Lotus Retail. Click **Lotus Retail**: Home reloads and the menu now says **Agency · Lotus Retail**; Settings → Brands shows only Lotus brands | | |
| 4.15 | Avatar → **Sign out**, then open http://localhost:3200/settings | Back on the sign-in page; the settings are not shown | | |
| 4.16 | Phone width (390 px), in English and Arabic: sign-in, code, Settings → Company, Brands and Users | The blue panel is hidden, the logo sits above the card; tables become cards; buttons are full width; nothing cut off, Arabic mirrored | | |

## M00-11 · Company sign-up and password reset

A company can sign up on its own, and anyone can reset a forgotten password (ADR-0002, standalone first). Every email lands in the test mailbox http://localhost:8026. Use a private window (⇧⌘N) so you are not signed in. Sign-up is on by default (`SIGNUP_ENABLED=true` in `.env`).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 11.1 | Open http://localhost:3200/sign-in | Under **Continue**: a **Forgot password?** link and "New to WHIN-MKT? **Create an account**" | | |
| 11.2 | Click **Create an account**, then **Continue** with every field empty | The **Create your company** page. "This field is required." under Company name, Country, Your name and Work email; "Use at least 10 characters." under the password | | |
| 11.3 | Fill in Company name `Saffron Studio`, Country **India**, Your name `Meera Iyer`, Work email `meera@saffron.test`, a 10+ character password twice (write it down), click **Continue** | The **Check your email** page with a box for the 6-digit code. The test mailbox has "Your WHIN-MKT sign-up code: ……" to meera@saffron.test, naming Saffron Studio. Nothing is created yet: `owner@lotusretail.test` → Settings → Users does not list Meera | | |
| 11.4 | Type `000000`, click **Create my company** | Red "This code is not right. Check the latest email and try again." | | |
| 11.5 | Type the code from the email, click **Create my company** | You land on Home, signed in at once (no second code). Avatar menu: **Meera Iyer**, **Owner · Saffron Studio** | | |
| 11.6 | Menu → **Administration → Settings** | Company: Legal and Display name **Saffron Studio**, Country **India** (locked), **INR · Indian rupee**, Fiscal year starts in **April**, **Asia/Kolkata**, **Lakh and crore**. **Brands**: one brand **Saffron Studio**. **Users**: Meera Iyer (you), **Owner**. **Roles & limits** shows the default limits. **Audit log**: "Created · Company · Saffron Studio" by Meera Iyer | | |
| 11.7 | Avatar → **Sign out**. In a new private window sign up again: Company `Oasis Events`, Country **United Arab Emirates**, a new email `omar@oasis.test`, name `Omar Saleh`; enter the emailed code | Signed in as Omar. Settings → Company: **AED**, **Asia/Dubai**, **January**, **International**, Jurisdiction **Mainland**; one brand **Oasis Events** | | |
| 11.8 | Sign out. Sign up once more with Work email `owner@lotusretail.test` (any company name) | The same **Check your email** page as before (it does not say the email is taken). The mailbox has "Someone tried to sign up to WHIN-MKT with your email" to owner@lotusretail.test with a **Reset your password** button, and no code. No new company appears for Priya | | |
| 11.9 | Sign in as `owner@lotusretail.test` in a normal window and leave it open. In a private window open http://localhost:3200/sign-in → **Forgot password?**, enter `nobody@example.test`, click **Email me a link**; then do the same with `owner@lotusretail.test` | Both times the same green "If this email has an account, we sent a link to it. The link works once, for 30 minutes." Only the second one sends an email: "Reset your WHIN-MKT password" to owner@lotusretail.test | | |
| 11.10 | Open the email's **Choose a new password** link. Enter `Whin-Mkt-Local-2026` twice (the same password, so later sections still work), click **Save new password** | The sign-in page says "Your password was changed. Sign in with the new one." The mailbox has "Your WHIN-MKT password was changed". In the normal window, reload any page: you are back on sign-in (every session was signed out) | | |
| 11.11 | Open the same reset link again and try to save a password | Red "This reset link is not valid or has already been used." with an **Ask for a new link** link | | |
| 11.12 | Sign in as `owner@lotusretail.test` (password and emailed code). Also sign in as the same person in a second browser. In the first: avatar → **Change password**. Enter a wrong current password and a new one twice, click **Change password**; then the right current password `Whin-Mkt-Local-2026` and new password `Whin-Mkt-Local-2026` twice | First "This password is not right." under Current password. Then green "Your password was changed. Your other devices were signed out."; this window stays signed in, the second browser goes back to sign-in on its next page. Settings → **Audit log** shows **Password reset asked for** (by System), **Password reset** and **Password changed** (by Priya Sharma); no password, code or link appears in any entry | | |
| 11.13 | In English and Arabic, at phone width (390 px): Sign in, Create your company, Check your email, Forgot password, Choose a new password, and avatar → Change password | Everything fits, nothing cut off, Arabic right to left; the Hindi texts show when you choose **हिन्दी** | | |
| 11.14 | (Optional) Stop `pnpm start:all` (Ctrl+C), set `SIGNUP_ENABLED=false` in `.env`, start it again; open http://localhost:3200/sign-up and http://localhost:3200/sign-in | `/sign-up` shows **Page not found**; sign-in has no **Create an account** link (Forgot password? stays). Set it back to `true` | | |

## M00-06 · Languages: English, Arabic, Hindi

The language switch is on the sign-in pages and in the avatar menu. The language is saved on the signed-in person (and on this device for the sign-in page).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Sign out. On the sign-in page (http://localhost:3200/sign-in) look top right | A language switch **English · العربية · हिन्दी**, with English pressed | | |
| 6.2 | Click **العربية** | The sign-in page is in Arabic and mirrored: the blue panel on the right, the switch on the left; Arabic font | | |
| 6.3 | Reload the page | Still Arabic (remembered on this device) | | |
| 6.4 | Sign in as Priya Sharma; avatar menu → **हिन्दी** | Home in Hindi in the Devanagari font; "WHIN-MKT", "API" and the currency codes INR and AED stay in Latin letters | | |
| 6.5 | On Home scroll to **Sample figures**; look at them in Hindi, then in Arabic and English (avatar menu) | India company: **INR 12,34,567.50** (lakh grouping); UAE company: **AED 1,234,567.50**; the currency code is always shown; digits are 0–9 in every language | | |
| 6.6 | Phone width (390 px): the sign-in page and Home, in Arabic and in Hindi | Nothing cut off or overlapping | | |
| 6.7 | Avatar menu → **العربية**; open http://localhost:3200/api/v1/nothing-here | The text answer's message is in Arabic: "لم نعثر على ما طلبته."; choose **हिन्दी** in the avatar menu and open it again: the message is in Hindi | | |
| 6.8 | Avatar menu → **English** | Back to English, left to right | | |

## M00-03 · WHIN app shell

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Signed in as Priya Sharma (`owner@lotusretail.test`), open http://localhost:3200 on a wide screen (1440 px) | Dark navy header: **Menu** pill, the **whin MKT** logo (MKT on the amber box), a centred **Search apps** pill, the Inbox icon with an amber **4** and a round avatar with your initials **PS**. Below: the navy Home hero "Your marketing, from budget to ROI" and the **Top apps** card | | |
| 3.2 | Click **Menu** | A drawer opens from the start side: search box, **Favourites**, then the groups My work · Plan · Create · Audience · Channels · Automate · Insights · Administration. Apps not built yet say **Coming soon** in their description and cannot be opened (Tab skips them; the arrow keys reach them). Pressing Tab repeatedly stays inside the drawer | | |
| 3.3 | In the drawer type `whats` | Only **WhatsApp, SMS & push** remains. Type `zzz`: "No apps match “zzz”" | | |
| 3.4 | Clear the search; under **My work** click the star next to **Inbox** | Inbox is added to Favourites (top of the drawer and on Home's Top apps). Reload: still there | | |
| 3.4b | In **Favourites** click the star next to **Campaigns** | Campaigns leaves Favourites and Home's Top apps; reload: still gone. Star it again to bring it back | | |
| 3.5 | Press **Esc** | The drawer closes and focus returns to the Menu pill | | |
| 3.6 | Click the **Search apps** pill in the header | The Menu opens with the cursor in its search box | | |
| 3.6b | On Home click the **Campaigns** tile | The Menu opens (Campaigns is not built yet). Then type http://localhost:3200/campaigns in the address bar: inside the usual header, a page **Page not found** — "The address may be wrong, or this part of WHIN-MKT is not ready yet." — with a **Back to Home** button that takes you Home | | |
| 3.7 | Click the Inbox icon | The Inbox page with **4** requests waiting (details in M00-08). Do not decide any of them yet | | |
| 3.8 | Click the avatar **PS**, choose **Dark** | The whole app turns dark at once; reload keeps dark. Choose **System**: follows the computer's setting | | |
| 3.9 | In the avatar menu choose **العربية** | Everything mirrors: Menu pill and logo on the right, avatar on the left; the drawer opens from the right | | |
| 3.9b | In the avatar menu choose **हिन्दी** | Menu, app names and Home are in Hindi; WHIN-MKT and app codes (CRM, SMS) stay in Latin letters. Choose **English** again | | |
| 3.10 | Tablet width (834 px) | The centred search pill is replaced by a search icon (centred in its circle) next to the Inbox icon | | |
| 3.11 | Phone width (390 px) | No Menu pill in the header; a bottom tab bar with **Home**, **Inbox** and **Menu**; nothing hidden under the tab bar when scrolled to the bottom | | |
| 3.12 | On the phone, tap **Menu** in the tab bar | The Menu drawer opens | | |

## M00-05 · Roles and permissions

What each role may do is in `docs/permissions.md`. Use a wide window unless a step says otherwise; codes come from the test mailbox. The steps count on fresh sample data (`pnpm db:reset`, see Before you start): the agency starts with Lotus Home only at Lotus Retail.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Sign in as `owner@lotusretail.test` → Menu → **Settings** | Seven tabs: **Company · Brands · Users · Roles & limits · Audit log · Integrations · Country packs** | | |
| 5.2 | Open **Roles & limits** | **Approval limits**: Owner "No limit" / "No limit", **Fixed**; Marketing manager **50,000** and **INR 1,00,000.00**; Marketer **5,000** and **INR 10,000.00**; Viewer, Agency and AI agent **0** and **INR 0.00**, each "Default". Below, **What each role may do**: rows grouped (Company, Brands, People, … Approvals) with a ✓ or – for Owner, Marketing manager, Marketer, Viewer, Agency, AI agent; e.g. "Export contacts" ✓ only for Owner and Marketing manager. No codes like `contacts:export` on screen | | |
| 5.3 | ⋯ on **Marketer** → **Edit limits**; type `5k` in Max audience and `12.345` in Max spend, **Save** | "Enter a whole number, 0 or more." and "Enter an amount, e.g. 10000 or 2500.50."; nothing saved | | |
| 5.4 | Enter `8000` and `25000.50`, **Save** | "Limits for Marketer saved."; the row shows **8,000**, **INR 25,000.50**, "Changed by an owner". Set it back to `5000` / `10000`. The Owner row has no ⋯ | | |
| 5.5 | **Users** tab | Each member shows a **Brands** column ("All brands"; Sam Agency: "Lotus Home"). Your own row (Priya Sharma (you)) has no ⋯; the others have ⋯ with **Change role** and **Remove from company** | | |
| 5.6 | ⋯ on **Sam Agency** → **Change role**: untick every brand, **Save**; then tick **Lotus Kids** too, **Save** | First "Choose at least one brand."; then "Sam Agency is now Agency." and Brands shows both | | |
| 5.7 | **Invite**: email `studio@example.test`, role **Agency** | A **Brands they work on** list appears; **Send invitation** without a brand says "Choose at least one brand."; tick **Lotus Home** and send: "Invitation sent to studio@example.test." Cancel the invitation afterwards | | |
| 5.8 | Sign out; sign in as `agency@example.test` (opens Desert Bloom), avatar → switch to **Lotus Retail** | The Menu has no **Marketing plan** or **Budget & spend** apps (the Plan group shows only Campaigns), and Settings has only **Company · Brands · Country packs**. **Brands** lists only the brands assigned in 5.6 (Lotus Home, Lotus Kids) | | |
| 5.9 | As the agency, open http://localhost:3200/settings/users and http://localhost:3200/settings/roles | A lock and "You don't have access to this page — Your role (Agency) at Lotus Retail does not include it. Ask an owner of the company if you need it." with **Back to Home** | | |
| 5.10 | As the agency, open http://localhost:3200/api/v1/members | The browser shows a short text answer containing `"code":"forbidden"` and "You don't have permission to do this." — the API refuses it too | | |
| 5.11 | Sign in as `viewer@lotusretail.test` → Menu | No **Contacts & segments**, **Lead capture**, **Loyalty** or **AI agents**; **Analytics & ROI** is there. Settings → Company is read-only with "Your role can read these settings but not change them."; **Roles & limits** shows the limits with "Only an owner can change approval limits." and no ⋯ | | |
| 5.12 | Sign in as `manager@lotusretail.test` → Settings → Users → **Invite** | The role list has no **Owner**, and the sheet says "Only an owner can invite another owner."; members have no ⋯ (only owners change roles) | | |
| 5.13 | As the owner: ⋯ on **Kavya Nair** → **Change role** → **Owner**, **Save**. Sign in as `manager@lotusretail.test` (Kavya) → Settings → Users | "Kavya Nair is now Owner." For Kavya, her own row has no ⋯ (nobody changes their own role); Priya's row has ⋯. As Kavya, change Priya to **Marketing manager** and back to **Owner** (both work: two owners). Then sign in as Priya and set Kavya back to **Marketing manager**. A company never loses its last owner (the API refuses it) | | |
| 5.14 | As the owner, ⋯ on **Neha Rao** (joined in 4.13) → **Remove from company** → confirm | "Remove Neha Rao? They lose access to Lotus Retail at once. Their past work stays." → "Neha Rao removed."; she is gone from the list after a reload | | |
| 5.15 | Phone width (390 px), English and Arabic: Settings → Roles & limits and Users | Limits become cards; the matrix shows a **Show for role** choice with ✓ / – per permission; Arabic is mirrored; nothing cut off | | |

## M00-09 · Audit log

Use a wide window unless a step says otherwise. Sign-in codes: see "Before you start" (test mailbox http://localhost:8026). Times on the page are in the company's time zone (Lotus Retail: Asia/Kolkata).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 9.1 | Sign in as `owner@lotusretail.test` → Menu → **Administration → Settings** | The settings strip shows **Company · Brands · Users · Roles & limits · Audit log · Integrations · Country packs** | | |
| 9.2 | Click **Audit log** | A list with columns **Time, Who, Action, Record**, newest first. The top rows include your own **Signed in** (Who: Priya Sharma, Record: Person Priya Sharma) with today's date and time in India time, written like "1 Dec 2026, 14:20" (day, short month, year, 24-hour time). The sentence above says times are in Asia/Kolkata and entries can never be changed or deleted | | |
| 9.3 | **Company** tab: change **Display name** to `Lotus Retail Test`, **Save**; then back to **Audit log** | A new top row **Changed · Company Lotus Retail Test** by Priya Sharma. Click it: a side panel shows Time, Who, Record ID, Request ID, Client address and a table **What changed** with one line: Display name — Before `Lotus Retail` (red tint) — After `Lotus Retail Test` (green tint). Set the name back to `Lotus Retail` afterwards | | |
| 9.4 | **Brands** → **Add brand** `Audit Test`; rename it to `Audit Test 2`; ⋯ → **Archive**; ⋯ → **Restore**. Back to **Audit log** | Four new rows for the brand: **Created**, **Changed**, **Archived**, **Restored**. The archive row's panel shows Status: Before **Active**, After **Archived** | | |
| 9.5 | In the panel of any Audit Test row click **This record's history** | The list shows only that brand's four rows, with a chip "History of one record: Brand …"; click the **×** next to it to see everything again | | |
| 9.6 | **Users** → **Invite** `audit.person@lotusretail.test` as **Viewer**; ⋯ → **Resend**; ⋯ → **Cancel invitation**. Back to **Audit log** | Rows **Created**, **Sent**, **Cancelled** for **Invitation a\*\*\*@lotusretail.test**: the email is masked everywhere in the log; the invitation link never appears | | |
| 9.7 | Filters: **Action** → **Archived** | Only archive rows remain. Set **Action** back to "Any action"; choose **Who** → Priya Sharma: only her rows | | |
| 9.8 | **More filters** → **From** and **To** = today's date | Only today's rows. Set **From** later than **To**: a red message "The end date must be on or after the start date." and the list does not change. Clear both dates | | |
| 9.9 | Click **Export CSV** (with **Action** = Changed) | A file `audit-log-<today>.csv` downloads. Opened in Excel or Numbers: a header row in the language you use the app in (English: Time (UTC), Time (Asia/Kolkata), Actor type, Who, Agent, Action, Record type, …) and only the "update" rows. The export itself now shows in the log as **Exported · Audit log CSV**. (Over 50,000 rows a yellow message says only the first 50,000 were exported.) | | |
| 9.10 | **Brands** → **Add brand** named `=1+1 حملة` → **Audit log** → **Export CSV** | In the spreadsheet the record cell reads `'=1+1 حملة` as text (not 2), and the Arabic word is readable | | |
| 9.11 | Sign out. On the sign-in page enter `owner@lotusretail.test` with the password `wrong-password`; then sign in properly, typing `000000` once as the code before the right code | Among the newest rows of the **Audit log** (order may vary slightly): **Signed out** (Who: Priya Sharma), two **Sign-in failed** rows with Who **Unknown visitor** and Record **Person Priya Sharma** (panels: Failed step **Password**, then **Emailed code**), and **Signed in** (Who: Priya Sharma). Choosing **Who** → Priya Sharma does not list the failed attempts. No password or code appears anywhere | | |
| 9.12 | Sign in as `owner@desertbloom.test` → Settings → **Audit log** | Only Desert Bloom's entries: none of the Lotus rows from the steps above, nobody called Priya Sharma | | |
| 9.13 | Sign in as `marketer@lotusretail.test` → Settings; then open http://localhost:3200/settings/audit. Then sign in as `manager@lotusretail.test` → Settings | Marketer: the strip has no **Audit log**; the page shows a lock and "You don't have access to this page"; opening http://localhost:3200/api/v1/audit shows a short text answer with `"code":"forbidden"` and "You don't have permission to do this.". Manager (Kavya Nair): the strip shows **Audit log** and the list opens, with **Export CSV** | | |
| 9.14 | As the owner: **Users** → ⋯ on **Rohan Gupta** → **Change role** to **Marketer**, **Save**, then back to **Viewer**; **Roles & limits** → ⋯ on **Viewer** → **Edit limits** → Max audience `10`, **Save**. Back to **Audit log** | Two **Changed · Membership Rohan Gupta** rows (panel: Role **Viewer** → **Marketer**, then back) and **Changed · Approval limit Viewer** (Max audience per send 0 → 10). Set Max audience back to `0` afterwards | | |
| 9.15 | As the Lotus owner, avatar menu → **العربية** → Settings → **سجل التدقيق** | Everything in Arabic and mirrored: columns الوقت، من، الإجراء، السجل; open a row: "ما الذي تغيّر" with قبل / بعد. Switch back to **English** | | |
| 9.16 | Phone width (390 px), English and Arabic: the audit log and a row's panel | Rows become cards (action as title, time under it, like "1 Dec 2026, 14:20"); tapping **anywhere** on a card (also its empty right-hand part) opens its panel; filters fold under **More filters**; the panel fills the screen and the before/after table wraps without being cut off | | |

## M00-07 · Country-pack engine

Country packs hold each country's marketing rules (consent, sending windows, sender names, holidays). Settings → **Country packs** shows them and has a **Check a message** form that asks the rules engine whether a planned message may go out. Nothing is ever sent. Sign in as Priya Sharma (`owner@lotusretail.test`), language English.

**Message A** (the starting point for 7.5–7.11): in **Country** click **United Arab Emirates**, then in **Check a message**: Channel **SMS**, Kind of message **Promotional**, Send date **1 December 2026** (click the date box and pick it, or type it), Send time **22:30**, Message text `Winter sale: 30% off. To stop, send B to 7726`, Language of the text **English**; Recipient: Consent to marketing **Given**, On the do-not-disturb list **No**, Recipient's own time zone **Same as the country**; Sender: SMS sender name `SALE`, Company registered in **United Arab Emirates**, Jurisdiction **UAE mainland**. Then click **Check**; the answer appears under the button.

**Message B** (for 7.12–7.15): in **Country** click **India**, then: Channel **SMS**, Kind **Promotional**, Send date **1 December 2026**, Send time **12:00**, Message text empty, Consent **Given**, Do-not-disturb **Yes**, SMS sender name empty, DLT entity ID `1101000000001`, DLT header ID `1105000000002`, DLT template ID empty, Company registered in **India**. Click **Check**.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Menu → **Settings** → **Country packs** | The page opens on **India** (Lotus Retail's country) in a **Country** switch "United Arab Emirates · India". **Overview**: Currency INR, Time zone Asia/Kolkata, Languages English · Hindi, Tax GST, Jurisdictions India | | |
| 7.2 | Click **United Arab Emirates** | Overview: AED, Asia/Dubai, English · Arabic, VAT, Jurisdictions "UAE mainland · DIFC (Dubai International Financial Centre) · ADGM (Abu Dhabi Global Market)". **Sending windows**: "Promotional: 09:00–18:00 (Asia/Dubai)". **Sender rules by channel** → SMS: "Promotional sender names start with AD- and are at most 11 characters including AD-." **Laws**: each with "Source: …", among them Cabinet Resolution No. 56 of 2024 "In force from 27 Aug 2024". **Holidays and seasons**: Ramadan "18 Feb 2026 – 19 Mar 2026" **Confirmed**, Eid al-Adha "27 May 2026 – 29 May 2026" **Approximate**, UAE National Day "2 Dec 2026" **Confirmed**, Dubai Shopping Festival "4 Dec 2026 – 17 Jan 2027" **Confirmed** | | |
| 7.3 | Click **India** | Tax GST; Sending windows "Promotional: 10:00–21:00 (Asia/Kolkata)"; the DPDP law lists "From 14 Nov 2025: …", "From 14 Nov 2026: …" and "From 14 May 2027: …". In **Check a message** with Channel **SMS**, **Kind of message** offers Promotional, Service (explicit consent), Service (implicit), Transactional, and DLT entity / header / template ID boxes are shown (India only) | | |
| 7.4 | Open http://localhost:3200/api/v1/country-packs/XX | A text answer with `"code":"not_found"` and "We could not find what you asked for." (there is no pack for XX) | | |
| 7.5 | Fill in **Message A** and click **Check** | Result **Blocked** with exactly two reasons, each marked **Blocks the message**: "Promotional SMS sender names must start with "AD-"." and "Promotional messages may only go out between 09:00 and 18:00 (Asia/Dubai); this one is set for 2026-12-01 22:30. Next allowed time: 2026-12-02 09:00." | | |
| 7.6 | Avatar menu → **العربية**; Settings → حزم الدول; fill in Message A again and click **افحص** | Result **محظور** with the same two reasons in Arabic, the first "يجب أن يبدأ اسم مرسل الرسائل النصية الترويجية بـ "AD-"." Switch back to **English** | | |
| 7.7 | In Message A change the sender name to `AD-WHIN` and the time to `10:00`, click **Check** | Result **Allowed** and "No rule stops this message." | | |
| 7.8 | Then also change **Jurisdiction** to **DIFC (Dubai International Financial Centre)**, click **Check** | Result **Allowed, with warnings**, one **Warning**: "Your company is in DIFC (Dubai International Financial Centre): its own data protection law also applies. Check with your advisor." Set Jurisdiction back to **UAE mainland** | | |
| 7.9 | In Message A set the sender name to `AD-WHINORAMK` (12 characters) and the time to `09:00`, click **Check** | Result **Blocked** with one reason: "The SMS sender name has 12 characters; the most allowed is 11, including the prefix." (09:00 itself is allowed) | | |
| 7.10 | Sender name `AD-WHIN`, time `18:00`, and delete " To stop, send B to 7726" from the message text; **Check** | Result **Blocked** with two reasons: the opt-out wording is missing, and 18:00 is already outside the 09:00–18:00 window | | |
| 7.11 | Put the text back as in Message A; sender name `AD-WHIN`, time `09:30`, Recipient's own time zone **Europe/London**; **Check** | Result **Allowed, with warnings**, one warning: "For the recipient it will be 2026-12-01 05:30 (Europe/London), outside 09:00–18:00 in their own time zone. Next time inside the window both in Asia/Dubai and for the recipient: 2026-12-01 13:00 (Asia/Dubai), which is 2026-12-01 09:00 for the recipient." | | |
| 7.12 | Fill in **Message B** and click **Check** | Result **Blocked** with two reasons: "Registered DLT details are missing: dltTemplateId." and "This number is on the NCPR do-not-disturb list, so promotional messages cannot be sent to it." | | |
| 7.13 | In Message B change Kind of message to **Service (implicit)**, **Check**; then to **Service (explicit consent)**, **Check** | Service (implicit): only the DLT reason (it may reach a do-not-disturb number). Service (explicit consent): both reasons again, like Promotional | | |
| 7.14 | Kind **Promotional**, Do-not-disturb **No**, DLT template ID `1107000000003`, Consent **Withdrawn**; **Check**. Then Consent **Given**, **Check** | Withdrawn: **Blocked**, one reason "This person has withdrawn consent for marketing messages." Given: **Allowed** | | |
| 7.15 | In the allowed Message B set the time to `09:59`, **Check**; then `10:00`, **Check** | 09:59: **Blocked**, "…Next allowed time: 2026-12-01 10:00."; 10:00: **Allowed** | | |
| 7.16 | Sign out; sign in as Rohan Gupta (`viewer@lotusretail.test`) → Settings → **Country packs** | The packs are shown (read only), but instead of the form: "Your role can read the country packs but not run checks." | | |
| 7.17 | Phone width (390 px), English and Arabic: Settings → Country packs | Cards stack; in Arabic the page is mirrored and time ranges still read 09:00–18:00; the form fields fill the width; nothing cut off | | |

How to add a country as data: [docs/integrations/country-packs.md](../integrations/country-packs.md). Legal readings taken without an advisor: [docs/compliance/working-decisions.md](../compliance/working-decisions.md).

## M00-10 · Links to WHIN-Finance and WHIN-CRM

Sign in as **owner@lotusretail.test** (see Before you start). Nothing here calls the real WHIN-Finance: mock mode uses built-in sample data. Contracts: [docs/integrations/](../integrations/README.md).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 10.1 | Open Settings and click **Integrations** | Two cards, **WHIN-Finance** and **WHIN-CRM**, each with the grey chip **Not connected**, Mode "Mock (sample data)", API key "Not set", Last test / Last sync "Never", Events received "None yet", and one button **Set up** | | |
| 10.2 | On WHIN-Finance click **Set up**. Keep **Mock**, Address `http://localhost:4000`, API key `whk_test_demo_key_WXYZ`, **Save** | Toast "WHIN-Finance connection saved. Test it to connect." The card shows API key **•••• WXYZ** (never the whole key), a Webhook address `http://localhost:4200/v1/integrations/finance/webhooks?connection=…` with a copy button (click it: toast "Copied.") and the buttons Send test event, New webhook secret, Edit, Sync now, Test | | |
| 10.3 | Click **Edit** again | The API key box is empty; under it "The saved key ends in WXYZ. Leave this empty to keep it." Click Cancel | | |
| 10.4 | Click **Test** | Chip turns green **Connected**; Last test shows today's date and time, like "1 Dec 2026, 14:25" (India time) | | |
| 10.5 | Click **Sync now** | Green line "Sync finished…"; "Last sync: new records (all so far)": Purchase orders 3 (3), Bills 4 (4), Card spend 5 (5), Invoices 6 (6), Payments 4 (4); Last sync shows now | | |
| 10.6 | Click **Sync now** again | Every count is **0** with the totals unchanged (3), (4), (5), (6), (4): nothing new since the last sync | | |
| 10.7 | Click **Send test event** | Toast "The sample service sent a signed invoice.posted event. It was received."; Events received shows **1** with the time. Click it again: **2** | | |
| 10.8 | Open http://localhost:3200/api/v1/integrations/finance/events | A text answer listing your events, newest first, type `invoice.posted`, status `received`, each with its `data`. Sample amounts are INR (open http://localhost:3200/api/v1/integrations — the key appears nowhere, only `"apiKeyLast4":"WXYZ"`) | | |
| 10.9 | On WHIN-CRM click **Set up**, API key `crm-invalid-key-1234`, Save, then **Test** | Red chip **Failed** and the red line "The API key was refused. Check it, or make a new key in the other system." (the mock refuses keys containing "invalid") | | |
| 10.10 | On WHIN-CRM click **Edit**, API key `crm-good-key-5678`, Save | Chip back to grey **Not connected** (a changed key must be tested again). **Test**: **Connected**. **Sync now**: Contacts 5, Companies 3, Deal stage changes 5 | | |
| 10.11 | On WHIN-Finance click **Edit**, choose **Live** and **Save** without typing a key | The form stops: "Enter the API key again: a saved key is never sent to a new address or mode." Now set Address `http://169.254.169.254`, API key `whk_test_demo_key_WXYZ`, **Save** | | |
| 10.11b | (continues 10.11) | Under Address: "This address is not allowed. Use the public https address of the other system." The same for `http://127.0.0.1:4001`, `http://2130706433` and `http://10.0.0.5`. Click **Cancel** (discard): the card is unchanged, still Mock and Connected | | |
| 10.12 | On WHIN-Finance click **New webhook secret** | A dialog asks first ("The old secret stops working at once…"). Confirm: a secret starting `whsec_` is shown once; "I have copied it" closes it. Reload the page: the secret is not shown anywhere | | |
| 10.13 | (Removed: a wrongly signed webhook is refused with 401 and never stored — this needs a developer tool, so it is covered by the automated tests, see the end of this guide.) | — | | |
| 10.14 | Click **العربية**, then **हिन्दी** | Whole page translated and, in Arabic, mirrored: chip on the left, labels on the right; status words متصل / فشل / غير متصل and कनेक्टेड / विफल / कनेक्ट नहीं | | |
| 10.14b | With WHIN-CRM showing **Failed** (10.9), switch the language to العربية without reloading | The red line changes to Arabic at once: "تم رفض مفتاح API…" | | |
| 10.15 | Phone width (390 px) in Arabic | Cards stack; buttons wrap and are easy to tap; the webhook address wraps; nothing cut off | | |
| 10.16 | Sign out; sign in as **marketer@lotusretail.test**; open Settings → Integrations | The same cards and status (Connected, counts) with "Your role can read these settings but not change them." and **no** buttons (Marketers may see integrations, not change them). Sign in as **owner@desertbloom.test**: both cards **Not connected** (Lotus Retail's links are not visible); set up Finance in mock mode, Send test event, open http://localhost:3200/api/v1/integrations/finance/events: the text answer contains `"currency":"AED"`. As the marketer, the same address lists the events **without** their `data` (only those who manage a link see what an event carried) | | |
| 10.17 | As the Lotus owner open Settings → **Audit log**, Record type **Integration** | Rows for your steps: Created / Changed (mode, address, key ending, never the whole key), Tested (result), Synced (counts), New secret made, Sent (mock event) and Received (by the system, event type only). No row shows a key or a `whsec_` secret | | |

## M00-08 · Inbox and approvals

Sample requests come with the sample data (`pnpm db:reset`) and are marked **Sample**: approving one changes nothing outside the Inbox. Sign-in codes: see "Before you start" (test mailbox http://localhost:8026). Do the steps in order (later steps use requests earlier steps leave waiting). How it works: [docs/integrations/inbox.md](../integrations/inbox.md).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Sign in as `owner@lotusretail.test` (Priya Sharma) | Home shows **Waiting for you 4** in the hero; the Inbox icon in the header has a **4** | | |
| 8.2 | Click the Inbox icon | **Inbox 4**, tabs **Waiting for me 4 · Raised by me 1 · All**. Four rows, each with a **Sample** chip: "Weekend sale SMS to 8,000 customers" (Arjun Mehta, 8,000 people), "Raise the Lotus Home search budget" (Ads agent for Kavya Nair, INR 1,50,000.00, **High risk**), "New Instagram caption for Lotus Kids" (Content agent for Arjun Mehta, **Low risk**, with a checkbox), "Move the Diwali email to Friday 10:00" (Strategist agent for Priya Sharma, 12,000 people). Agent rows have an AI icon instead of initials | | |
| 8.3 | Open "Move the Diwali email to Friday 10:00" | The page shows **Awaiting approval**, **Normal risk**, **Sample**; Requested by "Strategist agent for Priya Sharma", Audience 12,000 people; a green-edged AI card "Proposal from the Strategist agent" with **High confidence 92%** and three reasons (one: "Emails sent on Friday mornings were opened 18% more often…"); **What changes**: Subject and Send time, before and after; **History**: "Strategist agent for Priya Sharma · raised the request". A blue note: "Your AI agent proposed this for you: agents propose, people approve." Buttons: Withdraw, Reject, Send back, **Approve** | | |
| 8.4 | Click **Send back**, leave the comment empty, click **Send back** in the panel | The panel stays open with "Say what should change." under the comment box; nothing is sent | | |
| 8.5 | Type `Keep Thursday, change the subject only` and click **Send back** | Message "Sent back: Move the Diwali email…"; status **Sent back**; History shows "Priya Sharma · sent it back" with your comment; the header count drops to **3**. Because the agent proposed it for you, you also see **Submit again** and **Withdraw** | | |
| 8.6 | Click **Submit again**, add `Subject changed`, confirm | Status **Awaiting approval** again; History adds "submitted it again" with the comment; the count is back to **4** | | |
| 8.7 | Click **Approve** | "Approved: Move the Diwali email…"; status **Approved**; Decided by Priya Sharma with the time; an **Applied** time; no decision buttons left; the header count is **3**; History has exactly one "approved it" line | | |
| 8.8 | Back in the Inbox tick "New Instagram caption for Lotus Kids", click **Approve selected (1)** | "1 approved."; the row disappears from Waiting for me; count **2**. Only low-risk rows ever have a checkbox | | |
| 8.9 | Sign out; sign in as `manager@lotusretail.test` (Kavya Nair); open the Inbox | The count is **1**: only "Weekend sale SMS…". "Raise the Lotus Home search budget" is not in Waiting for me (it is over her own spend limit of INR 1,00,000) | | |
| 8.10 | Tab **All** → open "Raise the Lotus Home search budget" | A note: "This is over your own approval limit: you can send it back or reject it, and someone with a higher limit can approve it." Buttons: Withdraw (her Ads agent raised it for her), Reject, Send back; **no Approve**. Reasons include "Commits INR 1,50,000: over the requester’s spend limit of INR 0." | | |
| 8.11 | Open "Weekend sale SMS to 8,000 customers" → **Reject** | A dialog "Reject “Weekend sale SMS…”?" saying nothing is sent or spent and it cannot be undone. Click **Cancel**: nothing changes. Click **Reject** again, add `Not this weekend`, confirm: status **Rejected**, History "Kavya Nair · rejected it · Not this weekend"; count **0**; Home says **Waiting for you 0** | | |
| 8.12 | Sign out; sign in as `marketer@lotusretail.test` (Arjun Mehta); open the Inbox | Count **0** and "Nothing waiting for you" (a Marketer cannot decide). **Raised by me** lists his "Weekend sale SMS…" (**Rejected**) and the Content agent's caption (**Approved**). Opening the SMS request: no Approve / Send back / Reject buttons, and the note "You raised this request, so someone else decides it." (before step 8.11 it also had **Withdraw**) | | |
| 8.13 | As the owner: Menu → Settings → **Audit log**, Record type **Approval request** | Rows for your steps: **Sent back**, **Submitted again**, **Approved** (Priya Sharma), **Rejected** (Kavya Nair), each with Status before/after in the panel. Comments are not in the log (they are in the request's History) | | |
| 8.14 | Sign in as `owner@desertbloom.test` (Layla Haddad) → Inbox | Four Desert Bloom samples (Ramadan journey, DSF banner headline with a low-risk checkbox, "Shift AED 2,000 from Meta to Google Ads", Sam Agency's email to 3,500 subscribers); none of Lotus Retail's. Opening http://localhost:3200/inbox/b0b00000-0000-4000-8000-000000000201 (a Lotus request) shows "This request does not exist, or you cannot see it." | | |
| 8.15 | Avatar menu → **العربية**; open the Inbox and a request | Everything in Arabic and mirrored: tabs بانتظار قراري · طلباتي · الكل; statuses بانتظار الموافقة / أُعيد للتعديل / تمت الموافقة / مرفوض / مسحوب; reasons in Arabic; the AI card "اقتراح من وكيل …" with ثقة عالية. Try **हिन्दी** too; switch back to **English** | | |
| 8.16 | Phone width (390 px), English and Arabic: the Inbox and a request | The bottom tab bar's **Inbox** shows the same count as the header icon; rows wrap with chips under the text; a low-risk row's tick box has a large tap area (tapping just beside the small box ticks it); the request's cards stack (History last); the Send back panel fills the screen | | |

## When you finish

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.17 | (Optional) Stop with Ctrl+C in the `pnpm start:all` window, set `WORKSPACE_PORT=5190` in `.env`, run `pnpm start:all` again | The workspace runs on http://localhost:5190. Set it back to 5180 afterwards | | |
| 2.10 | Run `pnpm stop:all` in the WHIN-MKT folder | WHIN-MKT stops; WHIN-Finance (if running) keeps running | | |

Covered by the automated tests (`pnpm test`, step 1.16) rather than by hand, because they need developer tools: a wrongly signed or expired webhook is refused and never stored, and bad signatures cannot use up a real sender's limit; a change made in a tab that still shows another company is refused ("This page was opened for another company…") and the page reloads; every API answer says it must not be cached; the web pages carry a Content-Security-Policy; the sample data and `pnpm db:reset` refuse to run against a production database.

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
