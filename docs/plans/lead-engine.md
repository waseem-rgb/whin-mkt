# M18 Lead engine — plan (owner direction, 10 Dec 2026)

**Owner direction.**
- No PRO tier: lead generation, lead quality checks and automatic campaigns after plan approval are **built in for every client**.
- Clients pay only for what they use (paid checks, paid connectors, messages above the allowance, extra AI, Google Maps searches) through a **prepaid wallet** they top up themselves.
- When a step needs credits, the client goes to a pay page, tops up, and comes back to the same step, which continues on its own.
- Ad spend is paid by the client straight to the ad platforms from their own ad accounts. WHIN-MKT never holds ad money.

## Owner decision, 10 Dec 2026: free while testing
The wallet (phase 1) is set aside. Everything in the lead engine is free while we test: no prices, no top-ups, no charges. Google Maps searches keep only the daily cap and the usage counter. The wallet decisions below wait until the owner picks them up again.

## Phases

| Phase | What | Stories |
|---|---|---|
| 0 | **Google Maps business finder** (owner asked to start here): search businesses by kind and area, save prospects, one-to-one outreach, convert to a lead with consent | M18-01, M18-02 |
| 1 | *(set aside: free while testing)* Wallet: price list, top-up (Razorpay India; UAE gateway to choose), usage ledger, GST/VAT invoices (via WHIN-Finance when linked), caps, low-balance alerts, pay-to-continue page | ~6 |
| 2 | Source passport (legal basis, consent wording and purposes per source) and proof queue (no proof means no marketing) | M18-03, M18-04 |
| 3 | (M18-06, M18-07 first) Quality gate: real-person checks (paid ones via the wallet), fraud and bot signals, duplicate history, consent check, AI fit and intent, grades A–D, review queue, quality per source, negative signals to ad platforms, bad-lead claim pack, quality dashboard | ~7 |
| 4 | Automatic campaigns once a plan is approved: each budget line becomes a ready campaign that launches within the plan's money, dates and limits; optimising within the line; anything outside the plan goes to the Inbox; stop all; undo; weekly report | ~7 |
| 5 | More channels: QR codes, gated downloads, Instagram/Facebook comment-to-DM, AI website chat, event badge scans, partner leads with consent proof, YouTube/TikTok/LinkedIn lead forms | ~7 |

## Google Maps business finder: the rules (WD-230)

1. **Official Google Places API only.** No scraping. A local mock is used when there is no key; real production refuses to run without a key.
2. **Google's storage rules.** Only the place ID is kept long term. Name, phone, address and website are read from Google when shown. They are kept only once the business itself gives them, by replying, filling in a form or agreeing on a call.
3. **Prospects are not contacts.** They have no consent. They cannot go into segments, sends, journeys or bulk messages.

   Outreach is one-to-one only:
   - a call task (with a DND warning for Indian mobile numbers);
   - the business's own website;
   - an invitation link shared personally.
4. **Turning into a lead.** A prospect who agrees becomes a lead through the lead intake, with the consent they gave (how, when, wording) and source `business_finder`.
5. **Cost.** Every search is counted per company, with a daily cap. Once the wallet exists, each search is charged to it.
6. **Display.** The "Powered by Google" mark, and an "Open in Google Maps" link per result.

## Decisions waiting for the owner
1. UAE payment gateway: Network International, Telr or Stripe UAE (Razorpay for India).
2. Prices: provider cost plus a margin, or a fixed price list.
3. Credits: expiry and refunds.
4. A monthly free allowance per company.
5. A CA/lawyer confirms that the closed prepaid wallet needs no RBI or UAE Central Bank licence.
6. A Google Maps Platform key with billing (the platform's own key; each client pays through the wallet).
