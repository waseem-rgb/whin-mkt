# Hands-on workflow review — 10 Dec 2026

Two independent reviewers tested every workflow on localhost through the real UI (Playwright), as Owner, Marketing manager, Marketer, Viewer and Agency, and as a customer on the public pages (1440 and 390 px). Scripts and screenshots: `qa/artifacts/wf-A/`, `qa/artifacts/wf-B/` (not committed).

- **Reviewer A:** approvals, plans, campaigns, content, sends, roles.
- **Reviewer B:** contacts, consent, privacy, journeys, leads, events, segments, roles.

**Not covered (next round):** surveys, loyalty and referrals, social post approvals, Autopilot approve/skip/undo, ads suggestions, push sends in depth.

Verdict: no broken core flow. The plan workflow (send back with a note, Fit the lines, withdraw, Replan with AI, change requests) is the strongest. The main gaps were missing context: approver notes on records, links from the Inbox, and unclear error messages.

| ID | Sev | Finding | Outcome |
|---|---|---|---|
| WFB-01 | P2 | Form answers (budget, message) and the form's campaign not copied to the lead | Fixed: `leadDetailsFrom()` + form campaign passed to intake; test in form-rules.test.ts |
| WFB-02 | P2 | Event registrants also got the lead "thanks for your enquiry" auto-reply | Fixed: no lead auto-reply for event registrations (ticket email is the reply) |
| WFB-03 | P2 | Event publish error "Some fields need attention" without naming the field | Fixed: toast lists the field messages and opens Details |
| WFB-04 | P2 | Guide promised journey "exit rules" that do not exist | Guide corrected (unsubscribed people's messages are blocked; goal = early exit) |
| WFB-05 | P2 | AI journey draft: list trigger, goal as branch, off-topic template | Fixed in AI instructions: goals for "stop when…", segment/manual for lists, topical templates |
| WFB-06 | P2 | Privacy request person picker: same-name contacts indistinguishable | Fixed: name · email/phone |
| WFA-01 | P2 | Shared sign-in limit locally; text said "15 minutes" | Local only (production trusts the proxy's visitor address, TRUST_PROXY_CLIENT_IP=on); wording fixed ("a few minutes, at most 15") |
| WFA-02 | P2 | No "Open the record" in the Inbox for plans/campaigns/posts/leads | Fixed |
| WFA-03/04/05 | P2 | Send-back/reject note not shown on campaign, content, email/WhatsApp/SMS/push sends | Fixed: new `GET /v1/inbox/last-decision` + `DecisionNote` banner on each record |
| WFA-06 | P2 | Guide: templates can be archived/restored | Guide corrected (Asset library only) |
| WFA-07 | P2 | Campaign "Approval" said "Approved by…" during re-approval | Fixed: shows "Waiting in the Inbox" |
| WFA-08 | P2 | Campaign dates outside the plan's period accepted | Fixed: `campaign_outside_plan` when the campaign lies wholly outside the plan |
| WFA-09 | P2 | WhatsApp/SMS broadcast schedulable with empty offer values | Fixed: `messaging_offer_missing` blocks scheduling |
| WFA-10 | P2 | New broadcast stays on the form after "Saved" | Button stays busy until the new draft page opens (no double create) |
| WFA-11 | P3 | "Allocate the remaining amount" when over-allocated | Message now points to Fit the lines (EN/AR/HI) |
| WFA-12/13/14/26/27 | P3 | Guide wording: request continuity, withdraw place, "superseded", limits per role, agency and plans | Guide corrected |
| WFA-21, WFB-11 | P3 | Ambiguous Cancel buttons in cancel dialogs | Confirm labels now "Yes, cancel the send" / "Yes, give up my place" |
| WFA-24 | P3 | Stale "Nothing is sent from WHIN-MKT yet" | Text updated |
| WFB-07 | P3 | Journey Make live banner repeated "This field is required." | Banner points to the step list; general problems still shown |
| WFB-08 | P3 | Import consent defaulted to "No consent" despite a mapped consent column | Defaults to "From a column in the file" |
| WFB-10 | P3 | Merge dialog: same-name people indistinguishable | Shows email/phone |
| WFB-12, WFB-14 | P3 | Guide: event email confirm; lead stages | Guide corrected (MQL → SQL → Accepted → Won/Lost) |
| WFB-18 | P3 | Consent tick boxes tiny on phones | Fixed (CSS) |
| WFB-19 | P3 | No email to the person on completed export | Guide explains: download and send yourself (by design) |
| WFB-20 | P3 | Blank settings pages for Marketer/Viewer | Not reproduced (screenshot shows the read-only page) |
| WFB-22 | P3 | Viewers offered as contact owners | Fixed |
| WFA-15/16/17/18/19/20/22/23/25/28, WFB-09/13/15/16/17/21/23 | P3 | Unchanged-change submit, change-rejected banner, Replan naming and AI figures, quarter picker, raw Inbox labels and UTC time, send counts before approval, quiet-hour figures at schedule, content draft blocked by brand checks, draft plans in the campaign picker, cancelling a scheduled campaign, import all-or-nothing wording, check-in labels, lead AI line 502 locally, segment preview 400 on an empty rule, repeat-submission consent wording, agency landing company, money format | Open for the next round (P3) |
