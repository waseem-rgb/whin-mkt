// M20: the audit record types of the real channels and the Send Governor (own file: parallel
// modules add their types elsewhere in AUDIT_RECORD_TYPES).
export const CHANNEL_RECORD_TYPES = ['live_sending', 'send_rules', 'channel_provider', 'channel_message', 'fallback_rule', 'in_app_message', 'sender_id', 'deliverability', 'push_app_keys'] as const;
