# M20 · Real channels and Send Governor — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. **Nothing in this guide reaches a real person or a paid account.** Every channel uses its **practice (mock)** provider. Live adapters exist behind configuration, but no live provider is called while the company's **Live sending** switch is off (the default), and the hand test never needs it on.

---

## M20-01 · Live email: Resend, SES and SendGrid behind the Owner's live-sending switch

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Settings → Sending**. | The **Live sending** card says **Off**: providers set to Live are never called, practice providers work as usual. An Owner sees **Switch live sending on**. | | |
| 1.2 | Sign in as the Lotus **marketing manager** (`manager@lotusretail.test`) and open Settings → Sending. | The card reads **Off** with "Only an Owner can switch live sending on or off"; no button. | | |
| 1.3 | As the owner press **Switch live sending on**. In the dialog press the confirm button without typing. | Nothing happens: the company name must be typed first. Press **Cancel**. (Leave it off for the rest of the guide.) | | |
| 1.4 | Open **Settings → Channels → Email**, brand Lotus Kids, **Edit provider**. Open the provider list. | **Resend** is offered beside Mock, Amazon SES, SendGrid, Brevo, Mailgun and SMTP. | | |
| 1.5 | Choose **Resend**, mode **Live**, region `us-east-1`, type an API key `re_practice_1234` and signing secret `whsec_cHJhY3RpY2U=`; save. Press **Test**. | Saved; the key shows only its last 4 characters (`1234`). The test answers "Live sending is off for the company, so the keys were not tried"; status **Not connected**. | | |
| 1.6 | Look at the brand's sending domain records. | Resend's records are listed: DKIM `resend._domainkey…` (TXT), MX and SPF on `send.<domain>`, and DMARC. | | |
| 1.7 | Put Lotus Kids back to **Mock** (Edit provider → Mock → save). | Status **Connected**, emails go to the test mailbox. | | |
| 1.8 | Add a contact `bounce.test@example.in` (Audience → New contact). On Settings → Channels → Email, brand Lotus Home, in **Practice tools** simulate **Hard bounce** for `bounce.test@example.in`. | "Event recorded". The address is on **Suppressions** (hard bounce). | | |
| 1.9 | Open the contact's profile → **Timeline**. | An **Email bounced** entry is at the top. | | |
| 1.10 | Simulate **Complaint** for another contact's address, then the same complaint again. | One **Marked as spam** entry on that person's timeline; the address is suppressed (complaint) and the email consent shows **Objected**. The second simulation is a new event (simulations get new ids) but the address stays suppressed once. | | |
| 1.11 | Open **Settings → Audit log**, filter type **Live sending**. | Empty while nobody switched it (or one entry per change, with who and when). | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Sending | | | | | | | | |
