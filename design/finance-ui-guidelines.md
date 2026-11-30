# WHIN Finance: UI guidelines (v4, WHINERP handbook)

**The rule:** WHIN Finance follows the **WHINERP UI/UX Handbook v1.0** (`docs/design/WHINERP_UI_UX_Handbook.pdf`) strictly. A user moving from WHIN-HR to WHIN Finance must not be able to tell where one product ends and the next begins.

This file only records:
- what Finance must decide that the handbook leaves to each module (logo tag, app list, Home cards, phone tabs);
- the few Finance extensions the handbook allows ("extend the system instead of styling one screen ad hoc").

If this file and the handbook disagree, the handbook wins, and this file must be corrected.

Order of precedence:
1. The handbook.
2. This file.
3. `docs/requirements.md` for screens, fields and flows.

v3 (permanent Zoho-style sidebar, blue #2453C8, IBM Plex Sans Arabic, settings gear) is **retired**. `whin-finance-reference.html` is replaced by the live `/design` showcase page.

---

## 1. Identity

| Item | Finance value |
| --- | --- |
| Logo | The owner's WHIN FIN artwork (25 Nov 2026, `WHIN_Logos_SVG`): wordmark `WHIN` with an amber dot on the i, and **`FIN`** on an amber box. Light screens: dark-grey wordmark, amber box (Option A). Dark screens and the dark sign-in panel: off-white wordmark (the approved dark version). Drawn by `Logo` in whin-ui from the `--logo-*` tokens. |
| Product name in copy | **WHIN-Finance** |
| Accessible name of logo | `aria-label="WHIN-Finance"` |
| Primary colour | Product blue `--brand` only. Finance has **no** colour of its own (the v3 green badge is removed). |
| Company colour | Header top line and avatar only, after the contrast check (handbook §2). |

---

## 2. What changes from v3 (checklist for every agent)

| v3 | v4 (handbook) |
| --- | --- |
| Permanent left sidebar, collapse rail, fly-outs | **Removed.** Header **Menu** pill opens the Menu drawer (search, Favourites, Recently used, groups). Phones: bottom tab bar. |
| Settings gear in the top bar | Removed. **Settings** is an app in the ADMINISTRATION group of the Menu. Personal settings live in the avatar menu. |
| Top bar: search, company switcher, language, gear, inbox, avatar | Header (handbook §6): Menu pill · logo · centred search · company name (opens the company switcher) · Inbox with count · Notifications bell · avatar. The language switch moves into the avatar menu. |
| Tokens `--bg`, `--text`, `--primary`, `--border`… | Handbook tokens **verbatim** (Appendix A): `--canvas`, `--ink`, `--ink-2`, `--brand`, `--brand-text`, `--line`, `--surface-2`, status tokens… Rename everywhere; no aliases left behind. |
| Blue #2453C8 | `--brand` #0B5FCC (dark theme #3B82F6 with dark ink on buttons) |
| Light only | **Light, dark and system** themes; the choice is stored on the user (server) and cached per device |
| Body 15px, title 28px, uppercase field labels 12.5px | Handbook scale only: Display 30/38 · H1 22/30 · H2 17/24 · Body 14/20 · Small 12/16 · Caption 11/14. Form labels are sentence case 600. Upper case only for caption labels in read-only fact lists and Menu group labels. |
| Arabic font IBM Plex Sans Arabic | Noto Sans Arabic (IBM Plex as fallback), line height 22px |
| Breadcrumbs only on record pages | Page anatomy (handbook §5): breadcrumbs → H1 → optional one-line subtitle → primary action + outline secondaries + Actions menu. Breadcrumbs on every page except Home (e.g. `Sales › Invoices`, `Invoices › INV-DXB-00045`). |
| Section list card (text only) on record pages | **Vertical tab rail with icons** (becomes a strip on narrow screens) |
| Edit on full pages | Master data and short edits in a **side sheet** (440px, 720px for `lg`; full screen on phones) with a pinned action bar |
| Draft pill grey | Draft = **info** tone (handbook §12 lifecycle) |
| Mixed icons | **Lucide only**, stroke 1.9, through the semantic registry (`icons.tsx`) |
| No gradients anywhere | Gradient allowed **only** on the Home greeting banner, exactly as the handbook specifies |
| Spinners, ad-hoc empty pages | Skeletons, and the handbook system states on every page and card |
| "Coming soon" pages visible to everyone | Undelivered apps are **hidden**; "Coming soon" preview only for Owners/admins |
| WCAG 2.1 AA | **WCAG 2.2 AA**, axe-core in CI |
| Desktop 1440 + phone 390 | Desktop 1440 + **tablet 834** + phone 390 |

---

## 3. Finance app registry (the Menu)

One entry per app in `apps.ts` (built from the existing module registry):
- id, label, one-line hint, group, permission, module switch (ORG-08), Lucide icon and hue.

Only apps the user has permission for, and whose module is switched on, appear.

Group labels are upper-case captions. Icon names are suggestions; use the nearest Lucide glyph if one is missing, and record the choice in `icons.tsx`.

| Group | App | Hint (EN) | Icon | Hue |
| --- | --- | --- | --- | --- |
| MY WORK | Home | Your tasks and figures | House | blue |
| | Inbox | Approvals and requests | Inbox | blue |
| SALES | Customers | Contacts and balances | UsersRound | blue |
| | Quotes | Estimates for customers | FileText | indigo |
| | Sales orders | Confirmed orders | ClipboardList | indigo |
| | Delivery challans (IN) / Delivery notes (AE) | Goods sent | Truck | indigo |
| | Invoices | Bill your customers | ReceiptText | amber |
| | Recurring invoices | Repeating invoices | Repeat | amber |
| | Payments received | Money in | HandCoins | green |
| | Credit notes | Returns and corrections | FileMinus | rose |
| PURCHASES | Vendors | Suppliers and balances | Store | blue |
| | Purchase orders | Orders to vendors | ClipboardList | indigo |
| | Bills | Vendor bills to pay | Receipt | amber |
| | Expenses | Spending and claims | Wallet | amber |
| | Payments made | Money out | HandCoins | green |
| | Vendor credits | Credits from vendors | FileMinus | rose |
| ITEMS | Items | Goods and services | Package | teal |
| BANKING | Bank accounts | Balances and feeds | Landmark | teal |
| | Reconciliation | Match bank lines | ListChecks | teal |
| | Bank rules | Automatic categorising | Workflow | teal |
| ACCOUNTING | Chart of accounts | Accounts and balances | ListTree | violet |
| | Journal entries | Manual entries | BookOpen | violet |
| | Opening balances | Starting figures | Scale | violet |
| | Transaction locking | Lock date | Lock | slate |
| PAYROLL | Pay runs | Monthly salaries | Banknote | amber |
| | Employees | Payroll records | Users | violet |
| | Payslips | Issued payslips | FileText | amber |
| | Final settlements | Leavers' dues | FileCheck | amber |
| TAX & COMPLIANCE | UAE: VAT returns, Corporate tax, E-invoices · India: GST returns, E-invoices, E-way bills, TDS | Filing and deadlines | CalendarCheck / FileCheck2 / Truck | green |
| REPORTS | Reports | Statements and analysis | ChartColumn | amber |
| ADMINISTRATION | Settings | Company, taxes, numbering | Settings | slate |
| | Users and roles | Access and approvals | ShieldCheck | slate |
| | Import data | Bring in records | Upload | slate |
| | Audit log | Who changed what | History | slate |

Default **Favourites** for a new user, by role:
- Owner / Accountant: Invoices, Bills, Bank accounts, Reports.
- Sales: Invoices, Customers, Quotes.
- Purchaser: Bills, Vendors, Purchase orders.
- Payroll role: Pay runs, Employees.

---

## 4. Phones and tablets

- **Phone bottom tab bar:** Home · Inbox (badge) · two apps · Menu.
  - The two apps are the user's first two Favourites.
  - Defaults by role: Owner/Accountant Invoices + Bills; Sales Invoices + Customers; Purchaser Bills + Vendors; Payroll Pay runs + Employees.
- **Tablet:** handbook §5: top bar with the Menu pill and a search icon, Menu drawer, 2-column cards, grids with a pinned first column.

---

## 5. Settings and the avatar menu

- **Avatar menu** (handbook §6): name and role; language (English / العربية / हिन्दी); appearance (Light / Dark / System); density; security (two-step codes, sessions); last sign-in; Sign out.
- **Settings app:** one page laid out like a record profile, with a vertical tab rail grouped by caption labels:
  - ORGANISATION: Company, Branches, Modules
  - TAXES & COMPLIANCE: Taxes, Exemption reasons
  - DOCUMENTS: Templates, Numbering, Document lists
  - CUSTOMISATION: Custom fields, Contact and item rules
  - EMAIL: Mail settings
  - Users and roles, Import data and Audit log are their own apps (Section 3).
- Opening balances and the lock date stay in ACCOUNTING.

---

## 6. Home (Finance)

Handbook §6 layout:
- **Greeting banner:** date eyebrow, "Good morning, <first name>", company name. Quick actions as glass pills: New invoice · Record expense · New bill · Record payment, filtered by permission. **These replace the v3 quick-create "+" (APP-01).** The same actions also appear in unified search results.
- **Awaiting your action:** journal and bill approvals, invoices ready to send, bank lines to reconcile, pay run to approve, returns due within 7 days. Each row has an age chip, an inline primary action and Open.
- **Your top apps:** Favourites as worklet tiles.
- **Timely cards:**
  - Customers owe you (overdue part in error tone)
  - You owe vendors
  - Cash in bank (with "as of" date)
  - Next tax deadline (VAT / GST / TDS with date)
  - Getting started, until the setup steps are done; it then disappears
- The v3 Home "Dashboard" charts move to **Reports › Dashboard**.

---

## 7. Finance page patterns

| Page | Pattern |
| --- | --- |
| Any list (invoices, accounts, customers…) | DataGrid (handbook §8). The toolbar holds search, filters and the saved-views select (our ListView). Density, Export CSV and Columns sit on the end side. Bulk actions appear when rows are selected. Phones: card list with 3 key fields. |
| List–detail ("split view") | Handbook `.two-col` list–detail on desktop ≥ 1200px only. Selecting a row shows the record on the end side. Elsewhere the row opens the record page. |
| Master record (customer, vendor, item, account, employee) | Record profile (handbook §10): header card (icon/initials, name, subtitle, key facts with icons, status chip, primary **Actions** menu) + vertical tab rail + fact cards. Empty values show "—". Edits open in a side sheet. |
| Document record (invoice, bill, credit note, journal entry, pay run) | Same record profile. The first tab, **Document**, shows the document preview as the customer or auditor sees it. Other tabs: Payments / Allocations, Ledger impact, Activity, Attachments. |
| Short create/edit (customer, vendor, item, account, branch, user, tax rate) | Side sheet, 440px (720px `lg` for customer/vendor/item with addresses). Pinned action bar: Cancel (outline) · Save (primary). Toast after save. |
| **Document editor (extension E1)** for invoice, bill, quote, order, credit note, journal entry, expense | One full page, not a stepper: accountants enter many lines quickly. It contains: page header; cards (Customer and dates · Lines as an editable grid · Totals card with tax breakdown · Notes and terms · Attachments); and a **pinned action bar** at the bottom (Cancel · Save as draft (outline) · Save and send / Post (primary)). Built only from handbook components. Validation follows handbook §10. |
| Guided processes (company creation, opening balances, year-end, pay run, GST/VAT return filing) | Stepper page (Back / Next, summary as the last step, at most 4 steps). |
| Approvals (journals, bills, invoices, pay runs, expense claims) | Requests in the **Inbox** (handbook §10): route stepper, before/after values, history, Approve / Send back (comment required) / Reject. Nobody approves their own request. Approval limits come from roles. |
| Destructive actions | In-app dialog naming the object ("Void invoice INV-DXB-00045?"). Irreversible ones (delete company, void a filed return) ask for the name or number to be typed. |

---

## 8. Status words and tones

Use exactly these words in every module. Every chip shows the tone icon and the word.

| Tone | Words |
| --- | --- |
| info | Draft · Sent · Open · New · Submitted (e-invoice) |
| warning | Awaiting approval · Partly paid · Due soon · Sent back · Unreconciled · Waiting (e-invoice) · Needs attention (e-invoice) · Soft-closed (period) |
| success | Approved · Paid · Posted · Reconciled · Filed · Cleared (e-invoice) · Active · Published |
| error | Overdue · Rejected · Failed (e-invoice / payment) |
| neutral | Void · Cancelled · Reversed · Inactive · Closed · Not required (e-invoice) |

Period words (Module 5, GL-08): Open (info) · Soft-closed (warning) · Closed (neutral).

E-invoice words (Story 9a): Not required · Waiting · Submitted · Cleared · Rejected · Needs attention · Cancelled. "Waiting" carries a clock, like "Awaiting approval".

---

## 9. Money, numbers and dates

1. Amounts use `.num` (tabular digits) **and** `.ltr`, and are end-aligned in grids.
2. The currency is always visible: in the column header ("Amount (AED)") or as a small `--ink-2` code before the figure.
3. Decimals per currency: 2 (AED, INR, SAR, EGP), 3 (KWD, BHD, OMR, JOD). The UI never rounds or recalculates; it shows what the server returns.
4. Negative amounts: minus sign in `--error` in lists; brackets in formal reports.
5. Indian companies: lakh/crore grouping (12,34,567.00).
6. Dates on screen: "3 Nov 2026" by default. The company's date format setting is respected; ISO dates only in exports and APIs.
7. Identifiers (INV-…, GSTIN, TRN, IBAN, e-mails, phone numbers) use `.ltr`. No tabular digits on identifiers.
8. Western digits by default; Arabic-Indic digits are a user setting.
9. Printed documents (PDF invoices, payslips, returns) follow the statutory layouts in the country packs, not the app's theme. They are always light, whatever the user's theme.

---

## 10. Languages (extension E3: Hindi)

- English and Arabic exactly as the handbook says (§11).
- **Hindi** is added the same way:
  - `lang="hi"`, LTR;
  - font Noto Sans Devanagari 400/600/700 (Inter for Latin), line height 22px;
  - all strings through `t()` with an HI catalogue (falls back to English while incomplete).
- Setup data has EN / AR / HI fields where the country pack provides them.

---

## 11. Extensions to the handbook (send these to the WHIN-HR team for handbook v1.1)

- **E1 Document editor:** a full page with a pinned action bar (Section 7).
- **E2 List–detail split** on desktop for lists (uses the handbook's `.two-col`).
- **E3 Hindi** (Section 10).
- **E4 Printed documents** are always light and follow statutory layouts (Section 9).
- **E5 Finance status words** added to the lifecycle list (Section 8).

Each extension is built from handbook components and tokens, and appears on the `/design` page.

---

## 12. Clutter-free rules (Finance additions, all compatible with the handbook)

1. One navigation: the Menu. Tabs are underline tabs; record pages use the vertical tab rail.
2. A page title has at most one short subtitle line, and only when the purpose isn't obvious.
3. Help text only under fields where people really make mistakes; one short line, preferably an example ("e.g. 29ABCDE1234F1Z5").
4. Never repeat words: a card title must not repeat the page title or a field label.
5. One primary action per page or sheet; others are outline buttons or sit in the Actions menu.
6. At most one banner per page, only when someone must act or be warned. Status goes in chips.
7. Steppers: at most 4 steps; the last step is the summary with the final button.
8. Dates in the company format; amounts with currency; codes as links.
9. No decorative icons except where the handbook places them (app tiles, rail, buttons, facts, task rows).
10. Forms in two columns on desktop, one on phones.
11. Sentence case; no marketing tone, no exclamation marks; nothing internal on screen (no step numbers, enum values, permission codes, "Coming in Step 9").
12. Empty states as in handbook §9.
13. Same job, same component.

---

## 13. Checking every screen

The handbook's §14 checklist plus Section 12 above, for every changed screen.

**Picture matrix for changed pages:**
- EN + AR (+ one HI spot check);
- light + dark;
- 1440 / 834 / 390.

**axe-core:** no serious or critical violations, in light and dark, LTR and RTL.

The `/design` page shows every component in every state, in both themes and both directions.
