# M29 · Agents 2 (part A) — fresh review

Result: Fixing (fix round 1 done, waiting for re-review)

| | |
| --- | --- |
| Reviewer | Fresh reviewer (Claude), did not build M29 |
| Started | 2026-12-12 |
| Commit | da8d01d8 |
| Stories | M29-07, M29-08, M29-09, M29-10, M29-01, M29-02, M29-03, M29-05, M29-06 |
| Hand-test guide | [docs/testing/M29-agents-2.md](../../docs/testing/M29-agents-2.md) |

The tracker opens the formal M29 review (`pnpm module review M29`) only after part B (M29-04, M29-11..17) is built; this file records the part A review and its fixes.

## Issues

| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | M29-02/07 | Major | Budget-change tools (ads.shiftBudget in optimiser-agent.service.ts:66-100, ads.setDailyBudget in ads-pacing.service.ts:162-195) report no usage, so every change counts as spend 0: the budget_change spend line, person/ai_agent approval limits and the agent daily spend cap never apply (probe: line 0.01 AED, 60.00 AED moved on its own). Migration 1773200000000 sets budget_change to auto where the Ads agent already paces on its own. | 96f7f199 | Fixed |
| 2 | M29-02 | Major | The shift applies changes with by:'person' (optimiser-agent.service.ts:83-86, 97-98) and needs only campaigns:edit: skips pacing's agent rules (mode "act", daily change count), records the person as actor, and lets marketers/agency users (or a downgraded schedule run-as person) change budgets without budget:edit. | 96f7f199 | Fixed |
| 3 | M29-05/08 | Minor | hygiene.fixEmails keeps full old/new email addresses in ai.run_steps.undo_data (hygiene-agent.service.ts:155-157); erasure does not clear them. | 92dc53de | Fixed |
| 4 | M29-02 | Minor | Shift undo lowers "to" then raises "from" in two transactions; if the raise fails the cap check, budgets are out of step and the step stays not undone (optimiser-agent.service.ts:93-99). | 96f7f199 | Fixed |
| 5 | M29-08/09 | Minor | Run detail shows raw outcome codes (hygiene_finding_gone, ads_shift_invalid, agent_daily_cap, tool_forbidden, agent_undo_changed, ads_pacing_*, ai_invalid_output) in EN/AR/HI (run-detail.tsx:25, 110, 170). | 95fd612d | Fixed |
| 6 | M29-03 | Nit | Undoing a saved research brief deletes it with campaigns:edit; deleting it through the API needs plan:edit (research-agent.service.ts:66 vs :136). | fe547dce | Fixed |
| 7 | M29-10/08 | Minor | contactNamesIn (ai/agents.service.ts:778) found contact names by substring (strpos), so a contact "Ann" made "Annual" personal data and memory refused the text (agent_memory_personal_data); main's memory.test.ts "erases every item at once" failed with 400 on the verification DB. Added by the coordinator during fix round 1. | b9b3fa0e | Fixed |

## Fresh review, 12 Dec 2026

Verdict: not ready to close: two major problems in the Optimisation agent's budget shift and its fit with the policy engine, both confirmed with a throwaway probe.

Tests run: API agents, ai, ads-pacing and mcp (18 files, 171 tests) and web agent-team (6 files, 19 tests), all pass. EN/AR/HI agent-team catalogues have the same 293 keys; no physical left/right CSS.

Checked and fine:
- Every agent write goes through callTool: tool scope, person's permission and ai_agent role, server-side typed schema, per-call limits, daily caps (row lock), then policy (stopped / never / suggest / ask / auto, strictest wins). Covers scheduled runs and MCP tools. Approvals re-check the kill switch and "never"; the kill switch stops later steps mid-run. Only owners who see every brand can change policies and the kill switch; audited. The gap is spend (issues 1 and 2).
- Simulation writes only the run log and one agent_run audit entry marked simulation: true; no data, Inbox requests or cap use.
- Undo is tenant-scoped, limited to the runner or agents:configure, needs the tool permission, works once, refuses when data changed, audited.
- Prompt injection: the planner can only pick code-built candidate keys; inputs are made in code; memory, brand voice, content and theme words reach the model only as data. Memory refuses emails, phones and names; support themes masked, words and counts only; hygiene sends only counts.
- Hygiene never deletes or merges; changes are undoable and audited, limit 50 per proposal; no consent changed.
- New tables have tenant_id, enable_tenant_isolation and minimal grants; due_schedules() is SECURITY DEFINER returning ids; ApiError EN/AR/HI complete; registerLoop; bounded queries.

Residual notes: undo is not blocked by the kill switch (reasonable, not in a WD); hygiene.suppressEmails treats any non-normalised stored email as invalid.

## Fix round 1, 12 Dec 2026

Fixer: Claude (did not build or review M29). Branch `fix/M29a-review`; one sub-branch per story merged with `--no-ff`. The tracker's `story fix` was not used: it sets the whole M29 module to Fixing while part B is still being built, so the fixes are plain commits "M29-0x fix: …".

| # | Change | Proving test |
| --- | --- | --- |
| 1 | `ads.shiftBudget` reports usage = amount moved, `ads.setDailyBudget` = sum of the raises (`AdsPacingService.raisesOf`); a tool's `usage` may now be async and gets the tool context (`ai/tool-registry.ts`, `ai/agents.service.ts`, also on approval). Migration `1773200000700_agents-budget-change-ask.sql` deletes the `budget_change = auto` rows without a spend line that no person set (back to the default *ask*). WD-430. | `optimiser.test.ts` "M29 fix #1": spend line 10 AED below the 60 AED shift → *ask* (`policy_spend_over`); cap 100 AED: first shift (60) runs, the next (120 in all) is refused `agent_daily_cap`; step spend 60.00. `ads-pacing.test.ts` "Act": with the default cap 0 the raise is refused `agent_daily_cap`; spend line 0.01 → asks; no line → runs, step spend ≥ 200. |
| 2 | The shift applies through `AdsPacingService.applyChanges` with `by: 'agent'`, `agentName: 'Optimisation agent'` (pacing *Act*, per-change percent and daily change count; by_name and audit actor "Optimisation agent · person"). Tool and undo require the person's `budget:edit`; the shift is not proposed without it. The AI agent role keeps *campaigns:edit* and is not given *budget:edit* (WD-430). | `optimiser.test.ts` "M29 fix #2/#4": marketer gets no shift candidate, handler and undo refuse `forbidden`; pacing on *Suggest* → `ads_pacing_act_off`. Main run test: both `ads.budget_changes` rows `made_by = agent`, by_name "Optimisation agent · …", audit actor agent "Optimisation agent". |
| 3 | `hygiene.fixEmails` keeps `{ id, fromDomain, toDomain }` only (output and undo data); the undo rebuilds the address from the contact's current email when it still has the fixed domain (`hygiene-agent.service.ts`). | `hygiene.test.ts`: the step's undo_data and output contain no "@"; the undo still restores the typo address. |
| 4 | New `AdsPacingService.applyChanges`: every change is checked (each sees the earlier ones' budgets) before any reaches the platform, in one transaction under the pacing lock; the shift and its undo use it (the undo inside the undo transaction). `applyChange` is now a one-change call of it. | `optimiser.test.ts` "M29 fix #2/#4": a raise over the cap leaves both budgets unchanged; an undo whose raise fails the cap leaves both as shifted, and succeeds once the cap allows. |
| 5 | `run-detail.tsx`: an unknown code shows `agentTeam.reason.other`; `agentTeam.reason.*` added in EN/AR/HI for every agent, tool, pacing and AI code (49 keys, texts from the API error catalogue). | `runs.test.tsx` "M29 fix #5": in EN, AR and HI no raw code (ai_invalid_output, hygiene_finding_gone, an unknown code) is on screen. |
| 6 | `research.saveBrief` undo requires `plan:edit` (`research-agent.service.ts`). | `research.test.ts`: the marketer's undo → 403 `forbidden`; the owner's undo removes the brief. |
| 7 | `contactNamesIn` keeps only names found as whole words (`hasName` in `ai/redaction.ts`); `maskNames`, the run-log and gateway redaction share one whole-word rule, case-insensitive, Unicode letters, marks and digits as word characters (Arabic, Devanagari). WD-431. `memory.test.ts` uses a long letters-only tag. | `memory.test.ts` "M29 fix #7": "Ann" not in "Annual report", in "call Ann today"; Arabic and Hindi cases; with a contact "Ann", memory accepts "Annual sale …" and refuses "call Ann today …". |

Working decisions: WD-430 (budget changes by agents: spend, permission, who), WD-431 (names as whole words; hygiene undo keeps no address). Hand-test guide: M29-02 rows 2.9–2.11.

Residual notes:
- A budget raise now needs the agent's daily spend cap (default 0) and the AI agent role's spend approval limit (default 0) to be raised before the Ads agent or the Optimisation agent can raise budgets, even on "Act with approval" (the call is refused by the cap before it can ask). This follows WD-28 but changes what companies that paced on "Act" see: an Owner has to raise the Ads agent's daily spend cap.
- The usage of `ads.setDailyBudget` is the raises asked for; a change the tool then refuses still counts that day (conservative).
- `applyChanges` calls the (mock) platform only after every check; a platform error part-way would roll back WHIN-MKT's records but the mock keeps the budget it was given (practice accounts only; real platforms are not in scope).
- Undo of a shift is a person's change (`by: 'person'`, no pacing *Act* needed), as pacing's own undo.
- Erasure does not clear `ai.run_steps.undo_data`; after this fix the hygiene typo undo data holds no address, so nothing personal remains there.

