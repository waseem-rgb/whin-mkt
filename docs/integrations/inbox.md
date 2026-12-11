# Inbox: how to ask for approval (M00-08)

Anything that contacts customers or spends money above someone's limits waits in the **Inbox** until a person approves it (REQUIREMENTS §3 principle 2, R-ROLE-2, R-ROLE-3, FR-00.8). Requests come from people and from AI agents on behalf of people. Code: `apps/api/src/modules/inbox/`. Modelled on WHIN-Finance's Inbox (UI-05), simplified: one decision per request (no multi-step routes or delegation yet).

## 1. Register your request type (once, at start-up)

```ts
@Injectable()
export class CampaignSendRequest implements OnModuleInit {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}

  onModuleInit() {
    this.inbox.registerType('campaign.send', {
      permission: 'sends:approve',            // the decider needs it, besides approvals:decide
      describe: {
        name: { en: 'Campaign send', ar: 'إرسال حملة', hi: 'कैंपेन भेजना' },
        fields: { sendTime: { en: 'Send time', ar: 'وقت الإرسال', hi: 'भेजने का समय' } },  // before/after field names
        reasons: { quiet_hours_near: { en: 'Sends close to quiet hours ({time}).', ar: '…', hi: '…' } },
      },
      onApproved: async (client, request, decider) => { /* schedule the send, in this transaction */ },
      onSentBack: async (client, request) => { /* the campaign is editable again */ },
      onRejected: async (client, request) => { /* … */ },
      onWithdrawn: async (client, request) => { /* … */ },
    });
  }
}
```

- Codes: lower-case words joined by `.` or `-` (`campaign.send`, `budget.line`, `agent.proposal`).
- Handlers run **inside the decision's transaction**, after the request row is locked and before the decision is saved: throwing refuses the decision and nothing is saved. Use only `client`.
- Import `InboxModule` into your module (it exports `InboxService`).

## 2. Raise a request inside your own transaction

```ts
await this.database.inTenant(tenantId, async (client) => {
  // … save the campaign as "Awaiting approval" …
  const requestId = await this.inbox.raise(client, {
    type: 'campaign.send',
    title: 'Diwali offer to 12,000 customers',                 // the requester's words, 1–200 characters
    record: { type: 'campaign', id: campaign.id, label: campaign.name },
    requestedBy: { type: 'user', id: person.id, name: person.name },
    // or an agent:  { type: 'agent', agentName: 'Strategist', onBehalfOf: { id: person.id, name: person.name } }
    before: { sendTime: 'Thursday 18:00' },
    after: { sendTime: 'Friday 10:00' },
    reasons: [{ code: 'audience_over_limit', params: { audience: 12000, limit: 5000 } }],
    risk: 'normal',                 // 'low' | 'normal' | 'high'; only 'low' may be approved together
    audienceSize: 12000,            // the approver's own audience limit must cover it
    spend: '25000.00',              // a decimal string in the company's currency; their spend limit must cover it
    confidence: '0.92',             // agents only, "0" to "1"
  });
});
```

- Ask `ApprovalLimitsService.needsApproval(company, { audienceSize, spend })` first (docs/permissions.md); raise only when `needed`.
- **No secrets**: before/after are cleaned like the audit log (`password|token|secret|otp|backup|code_hash|api_key` become `"[hidden]"`; add `sensitive: ['phone']` for others) and the database refuses an unhidden secret. Log counts, not recipient lists.
- **Reasons** are codes with parameters, written in the reader's language when read: shared codes (`audience_over_limit {audience} {limit}`, `spend_over_limit {spend} {limit}`, `contacts_customers`, `agent_proposal`) in `reason-texts.ts`, your own in `describe.reasons`. A number parameter is grouped as the company writes numbers (lakh or international); money is `{ amount: '25000', currency: 'INR' }`.
- Raising writes a **"raised"** history entry and an audit entry (`create`, record type `approval_request`; an agent's is shown as **AI · Strategist** for the person).

## 3. Who may do what

| Action | Who |
| --- | --- |
| See a request | Anyone with `approvals:decide` (Owner, Marketing manager); everyone else only their own (raised by them or by an agent for them). Another company's request is "not found" |
| **Approve** | `approvals:decide` + the type's permission + **their own** approval limits cover the request's audience and spend (the Owner has none) + not their own request |
| **Send back** (comment required) / **Reject** (comment optional; the screen asks first) | `approvals:decide` + the type's permission + not their own request |
| **Submit again** (after Send back) / **Withdraw** (awaiting or sent back) | The requester: the person, or the person an agent proposed for |
| **Approve selected** | Low-risk requests only, each checked as Approve; the others come back refused with the reason |
| A **notice addressed to one person** (`recipientId` in `raise`, notice types only, no audience or spend; M25 fix round 1) | Only that person sees it (in Waiting, All and the count) and acknowledges it, with the type's permission; `approvals:decide` is not needed. Approvers and the requester do not see it. Used by scheduled AI reports (one per recipient) and anomaly alerts (one per person allowed to see the alert) |

Every decision locks the request row, is refused when the request is no longer **Awaiting approval** (409 `request_not_awaiting`), and writes history and the audit log in the same transaction (`approve`, `send_back`, `reject`, `resubmit`, `withdraw`). The same person repeating the same decision (a double click) gets the result again and nothing is written twice.

Statuses: **Awaiting approval**, **Approved**, **Sent back**, **Rejected**, **Withdrawn**.

## Working decisions (autopilot, 1 Dec 2026), confirm with owner

1. **Agents propose, people approve.** An AI agent's proposal raised on behalf of person X is not X's own request: X may approve it (with `approvals:decide`, the type's permission and limits). R-ROLE-3 ("nobody approves their own request") applies to requests a person raised themselves. A person without `approvals:decide` (Marketer, Viewer, Agency) cannot decide even their own agent's proposals; they can withdraw them.
2. **Over your own limit:** a decider whose limit does not cover the request may **Send back** or **Reject** it (neither contacts anyone nor spends anything) but not **Approve** it. Such requests are not in their "Waiting for me" list or count; they see them under "All" with a note.
3. **"Waiting for me"** and the **header count** = requests awaiting approval that this person may approve now. "Raised by me" includes their agents' proposals.
4. The built-in type **`sample.agent-proposal`** ("Sample request", permission `campaigns:approve`) exists only so the Inbox can be tried before business modules: `pnpm db:seed` adds four per sample company, marked **Sample**; approving one only marks it applied.

## API

`GET /v1/inbox?view=waiting|raised|all&status=&type=&sort=newest|oldest&limit=` (any member; with `counts.waiting`, `counts.raisedOpen` and the registered `types`), `GET /v1/inbox/count`, `GET /v1/inbox/:id` (with `fields`, `reasons[].text`, `history`, `can`, `approveBlocker`), `POST /v1/inbox/:id/approve | send-back | reject` (`approvals:decide`; body `{ comment }`), `POST /v1/inbox/:id/resubmit | withdraw` (the requester), `POST /v1/inbox/bulk-approve { ids }` (`approvals:decide`, at most 100).

## Tables

`inbox.requests` and `inbox.request_history` (row-level security per company). `whinmkt_app` may read, add and update requests (never delete: unwanted ones are withdrawn) and only read and add history (append-only).
