// M29: Agents 2's audited records (their own file, so parallel modules add lines elsewhere).
export const AGENT_RECORD_TYPES = [/* M29-07 */ 'agent_policy', 'agent_kill_switch', /* M29-08 */ 'agent_step', /* M29-10 */ 'agent_memory', /* M29-03 */ 'research_brief', /* M29-02 */ 'optimiser_settings', 'ad_draft', 'agent_schedule', /* M29-05 */ 'hygiene_settings'] as const;
