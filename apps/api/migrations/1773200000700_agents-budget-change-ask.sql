-- M29 fix round 1 (WD-430): budget changes by agents now count what they add to daily spend, so the
-- budget_change policy's spend line, the approval limits and the agent's daily spend cap apply.
-- 1773200000000 set budget_change to "auto" with no spend line for companies whose Ads agent paced on
-- its own; such a row would let any amount through the policy. Those rows (made by that migration:
-- no person set them, no spend line) go back to the default: "ask". A person can set "auto" with a
-- spend line in Agent team › Policies.

-- Up Migration
DELETE FROM agents.policies
 WHERE action_type = 'budget_change' AND decision = 'auto' AND auto_spend_max IS NULL AND updated_by IS NULL;

-- Down Migration
-- Nothing to put back (the rows were the defaults of an earlier migration).
SELECT 1;
