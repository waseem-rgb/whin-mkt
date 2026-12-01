# ADR-0002: Standalone first, integrated when linked

- Status: **Accepted** (owner decision, 1 Dec 2026)
- Date: 1 Dec 2026

## Context

Some customers will buy only WHIN-MKT. Others will buy WHINERP with Finance, CRM and HR. The first plan assumed Finance and CRM were always there (budgets in Finance cost centres, ROI only from paid Finance invoices, leads handed to WHIN-CRM, payments through Finance).

## Decision

**WHIN-MKT must work completely on its own.** Every feature has a built-in way of working that needs no other WHIN app. When a customer also has WHIN-Finance, WHIN-CRM or WHIN-HR (or another accounting or CRM system), WHIN-MKT connects to it and uses it as the source of truth for that data — without changing how people use WHIN-MKT.

| Capability | On its own (built in) | When linked |
| --- | --- | --- |
| Sign-in and users | WHIN-MKT accounts, email + code (M00-04) | WHINERP single sign-on; users/teams from WHIN-HR |
| Approvals | WHIN-MKT Inbox (M00-08) | Shared WHINERP Inbox |
| Contacts and companies | WHIN-MKT contact store (M01) | Two-way sync with WHIN-CRM or another CRM |
| Leads and deals | Built-in lead pipeline: MQL → SQL → won / lost (M08-05) | Hand-off to WHIN-CRM; stages and outcomes come back |
| Budgets | Budgets kept in WHIN-MKT (M03) | Also created as WHIN-Finance budget lines / cost centres |
| Spend (actuals) | Entered by hand or imported (CSV), with receipts; ad spend from ad platforms (M13) | Committed (POs) and actual (bills, card spend) from WHIN-Finance |
| Revenue for ROI | Won deals, orders and purchases recorded in WHIN-MKT (API, CSV, website tracking, shop connectors) | Paid invoices from WHIN-Finance |
| Payments (events, loyalty) | A payment-gateway connector (e.g. Razorpay in India, a UAE gateway) and a simple receipt | WHIN-Finance payment links, invoices and credit notes |

Rules that follow:
1. **Every connection is optional.** The default is "Not connected"; nothing breaks or nags when it stays that way.
2. **Sources behind one interface.** Each capability reads through one provider interface (e.g. `SpendSource`, `RevenueSource`, `LeadDestination`, `PaymentProvider`) with a built-in provider and linked providers (WHIN-Finance, WHIN-CRM, later others such as Zoho Books, Tally, HubSpot). Screens never ask which one is in use.
3. **One source of truth per company.** When a link is switched on, the linked system becomes the source for that capability; built-in records are kept, labelled, and never double counted.
4. **Reports say where figures come from** ("Spend: entered in WHIN-MKT" or "Spend: from WHIN-Finance"). ROI is called *estimated* only when revenue is not tied to recorded payments.
5. **Standalone customers can sign up and run their company in WHIN-MKT alone.** Built in M00-11: public company sign-up confirmed by an emailed code (defaults from the country pack, first brand, the signer as Owner), forgot / reset password by an emailed link, and change password. `SIGNUP_ENABLED=false` switches sign-up off for installs that use WHINERP single sign-on.

## Consequences

- REQUIREMENTS §3 principle 5 and §9, PRODUCT_PLAN principle 5, and the acceptance criteria of M01-01, M03-03, M03-04, M07-04, M08-05, M09-02, M09-03, M10-02, M10-03, M12-03, M14-02, M15-01, M15-02, M15-03, M16-03 and M17-03 were updated on 1 Dec 2026 to "built in, plus linked when available".
- M00-10's integrations module (mock + live connectors, signed webhooks) is the base for every linked provider.
- Hand-test guides test each feature first with no links, then with the mock link switched on.
