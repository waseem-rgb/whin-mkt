# M17 system test

Scope: code review of `apps/api/src/modules/autopilot`, `apps/api/src/modules/mcp`, the send-time path in `send-dispatcher.ts`, the scores code and the segment `score` rule, both migrations (`1770300000000_autopilot-advanced-ai.sql` and `1770400000000_assistant-tokens.sql`), and the `agents.service.ts`, `same-origin.ts` and erasure changes. I checked them against WD-218 to WD-224 and KNOWN_GAPS.

Targeted vitest on `src/modules/mcp` and `src/modules/autopilot` (AI_PROVIDER=fake): **3 files, 28 tests, all pass.** I proved the MUST-FIX with a throwaway supertest file, then deleted it. Nothing was committed and no code was changed. The web/API servers were not started.

## MUST-FIX

1. **The segment `score` rule gets around `scores:view`, so Agency, the AI agents and MCP assistants can see who has a high score.**
   - **Where:** `apps/api/src/modules/segments/segment-rules.ts:479` (`scoreSql`) and `:323`/`:538`; `segments.service.ts:349` (`checkBody`, used by preview at `:496`, create at `:397` and update at `:429`); `ai/builtin-tools.ts:61` (`segments.preview`, EVERY_AGENT, includes `assistant`) and `:123` (`segments.create`).
   - **Scenario (reproduced):** an Agency user gets 403 on `GET /v1/scores`. The same user sends `POST /v1/segments/preview` with rules `{type:'score', model:'churn', band:['high']}` and gets 200 with counts and a sample of up to 20 names, emails and cities (`contacts:view`). Agency can also save that segment (`segments:edit`).
   - **Same leak through agents:** any in-app agent, and an MCP assistant token (including Agency's read-only token), can call `segments_preview` or `segments_create` with a score rule. Tool handlers run with the person's permissions, so the AI agent role's lack of `scores:view` is never checked against the rule's contents.
   - **Why it matters:** WD-222 says scores are visible only to `scores:view` (Owners, Marketing managers, Marketers), "not Viewers, Agency or agents". Viewers can also preview a score rule and get counts with masked names.
   - **Fix:**
     - In `checkBody` (and `checkRules`), refuse any rule tree that contains a `score` condition unless the caller has `scores:view` (`tool_forbidden` / `forbidden` on the field).
     - For agent and assistant calls, also refuse a `score` condition (the agent role has no `scores:view`). Do this by checking `roleHas(AGENT_ROLE,'scores:view')` in the tools, or by passing an "agent" flag into preview/create.
     - Add tests for Agency, Viewer and assistant tokens.

## SHOULD-FIX

- **CW-1: a token keeps working after its owner is demoted to a role without `assistants:use`.** `mcp/assistant-tokens.service.ts:168-177`: `authenticate` checks only that the person is still a member. A Marketer demoted to Viewer keeps MCP access with Viewer permissions, but WD-223 says "Who: `assistants:use` … not Viewers". Fix: return null (or revoke) when `!permissionsOf(role).includes('assistants:use')`.
- **CW-2: the scores overview shows people who withdrew profiling consent.** `autopilot/scores.service.ts:288-296`: the "top people" query reads `predict.scores` without `PROFILING_GIVEN` or the erased/merged filter. Until the next daily rescore, it still lists people who withdrew consent. WD-221 says they are shown "only while their latest profiling consent is given". Fix: join with the `USABLE` predicate, as `ofContact` does.
- **CW-3: autopilot approval can attach a segment the user made, not the catalogue rule.** `autopilot.service.ts:364-367` (segment kind) and `:381` (campaign kind) look the segment up only by name ("At risk of churn" / "Likely to buy"). If a person has made a segment with that name but different rules, approving links a draft campaign to an audience the proposal never described. No send happens, but the approver is misled. Fix: match on `rules` too, or always create the segment and link it by id.
- **CW-4: reading a contact's send times can rebuild an erased contact's profile.** `send-times.service.ts:206-212`: `ofContact` (a GET) runs `refresh`, which writes to `predict.send_times`. It does this even for an erased or merged contact, recreating an empty profile row after erasure deleted it. Fix: 404 for erased or merged contacts, or skip refresh for them.
- **CW-5: quiet hours use only the first matching rule.** `send-times.service.ts:31-40`: `windowFor` returns the first time-window rule that matches the channel and category. If a pack ever has two overlapping windows (law plus product policy), the stricter one may be ignored. Email has no window today. Fix: intersect all matching windows, or take the strictest.
- **CW-6: Agency sees company-wide lift figures.** `send-times.service.ts:163-170`: the overall lift query has no brand filter, so a brand-scoped user sees aggregates across all brands. The per-send list is filtered after `LIMIT 10`, so Agency may see fewer than 10 sends. Fix: filter by `brand_id` in SQL.

## Notes

- **MCP looks sound:**
  - Tokens are 32 random bytes, stored as SHA-256 with a 10-character prefix and shown once.
  - Scope, expiry (30/90/180 days), the cap of 5 active tokens (taken under an advisory lock) and revocation (by the person, or an Owner with brandIds null) are all correct.
  - The tenant is resolved through a SECURITY DEFINER hash lookup, and each call then runs under RLS in that tenant. The role and brands are re-read on every call.
  - Read-only tokens list and call only `kind:'read'` tools. Writes go through `callTool`, so with "Act with approval" they wait in the Inbox. A send or spend always waits, and the approver needs the tool's permission.
  - Executed, approval-requested and refused calls are all audited "Assistant (via MCP)", with the input masked.
  - The rate limits (per IP, then per token) are in place. The Origin check plus the JSON content-type check in `same-origin.ts` fail closed, including for `Origin: null` and a trailing-slash path. JSON-RPC validation (one message only, id types, notifications answered 202) is fine.
- **Autopilot looks sound:**
  - Actions come only from the fixed catalogue (`readPlanAnswer` drops unknown actions). The model sees aggregates and pack holiday names only, and contributes words only.
  - Approving can make only a segment, a draft campaign with no budget, or nothing. Edits cannot touch rules.
  - The kill switch is checked in prepare, edit and `applyApproved`, so it also covers Inbox approvals. Undo is limited to 24 hours and only to untouched records. Deciding needs `autopilot:decide` (Inbox type) plus `approvals:decide`.
- **Send-time optimisation looks sound:**
  - The control group uses a stable hash. Control and default people also pass through quiet hours.
  - The unique (send, email) key and the status lock in the dispatcher prevent double sends. The plan is computed outside the lock but discarded if the send has already started.
  - Profiles use the company's time zone (already a known gap).
- **Scores look sound:** the features are behaviour only (no protected attributes), each score has its top-3 reasons, consent is re-checked in the score rule and in `ofContact`, erasure deletes scores and send times, and both new migrations enable tenant isolation on every table.
- **Translations:** every new error code has EN, AR and HI text, and the `autopilot` (201 keys) and `assistants` (42 keys) message files have full AR and HI key parity with no untranslated strings.
- **By design, not findings:** the MCP tool-result text ("This tool does not exist…", the notes) is English only. A request already waiting in the Inbox stays approvable after its token is revoked, because a person decides it. The stdio bridge will send the token to any URL in `WHINMKT_MCP_URL`, including plain http; that is covered by the KNOWN_GAPS "before production" line. Send-time profiles do not need profiling consent; WD-220 takes this position explicitly, so the advisor should confirm it.

## Verdict

**Not passed: 1 MUST-FIX** (the segment `score` rule gets around `scores:view` for Agency, Viewers, the in-app agents and MCP assistants). Fix it with tests, plus CW-1 (demoted roles keep MCP access) and CW-2 (overview shows people who withdrew consent). After that the module is ready for the hand test.
