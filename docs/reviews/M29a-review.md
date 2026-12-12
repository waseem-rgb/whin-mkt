# M29 · Agents 2 (part A) — fresh review

Result: Fixing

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
| 1 | M29-02/07 | Major | Budget-change tools (ads.shiftBudget in optimiser-agent.service.ts:66-100, ads.setDailyBudget in ads-pacing.service.ts:162-195) report no usage, so every change counts as spend 0: the budget_change spend line, person/ai_agent approval limits and the agent daily spend cap never apply (probe: line 0.01 AED, 60.00 AED moved on its own). Migration 1773200000000 sets budget_change to auto where the Ads agent already paces on its own. | | Open |
| 2 | M29-02 | Major | The shift applies changes with by:'person' (optimiser-agent.service.ts:83-86, 97-98) and needs only campaigns:edit: skips pacing's agent rules (mode "act", daily change count), records the person as actor, and lets marketers/agency users (or a downgraded schedule run-as person) change budgets without budget:edit. | | Open |
| 3 | M29-05/08 | Minor | hygiene.fixEmails keeps full old/new email addresses in ai.run_steps.undo_data (hygiene-agent.service.ts:155-157); erasure does not clear them. | | Open |
| 4 | M29-02 | Minor | Shift undo lowers "to" then raises "from" in two transactions; if the raise fails the cap check, budgets are out of step and the step stays not undone (optimiser-agent.service.ts:93-99). | | Open |
| 5 | M29-08/09 | Minor | Run detail shows raw outcome codes (hygiene_finding_gone, ads_shift_invalid, agent_daily_cap, tool_forbidden, agent_undo_changed, ads_pacing_*, ai_invalid_output) in EN/AR/HI (run-detail.tsx:25, 110, 170). | | Open |
| 6 | M29-03 | Nit | Undoing a saved research brief deletes it with campaigns:edit; deleting it through the API needs plan:edit (research-agent.service.ts:66 vs :136). | | Open |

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
