// M17-04: the MCP server (Model Context Protocol, JSON-RPC 2.0 over Streamable HTTP, answers as
// plain JSON; stdio through scripts/mcp-stdio.mjs). An outside assistant (Claude or another MCP
// client) calls it with a person's assistant token and gets exactly the registered tools that
// person may use, checked by the same agent runtime as the in-app agents (AgentsService.callTool):
// the person's permission AND the AI agent role, the input schema, the limits and daily caps, the
// autonomy (writes go to the Inbox for approval by default; sends and spends always do), the
// audit log ("Assistant (via MCP)" for the person) and the run log. Local only: nothing here calls
// out (WD-223, WD-224).
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { messageIn } from '../../errors/messages.js';
import { AGENT_ROLE, roleHas } from '../identity/permissions.js';
import { checkLimits } from '../identity/request-limits.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { AgentsService } from '../ai/agents.service.js';
import { AGENTS, ASSISTANT } from '../ai/agents.js';
import { maskPersonalData } from '../ai/redaction.js';
import { type AgentTool, ToolRegistry } from '../ai/tool-registry.js';
import type { TokenPerson } from './assistant-tokens.service.js';

/** The protocol versions this server speaks (newest first). */
export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SERVER_INFO = { name: 'whin-mkt', title: 'WHIN-MKT', version: '0.17.4' };
/** Calls per token per minute, and requests per network address per minute (WD-223). */
export const MCP_LIMITS = { perToken: 60, perAddress: 120, seconds: 60 };

/** MCP tool names may only hold letters, digits, "_" and "-": contacts.search ⇄ contacts_search. */
export const mcpName = (tool: string) => tool.replace(/\./g, '_');

type JsonRpcId = string | number | null;
export type JsonRpcRequest = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
export type JsonRpcAnswer = { jsonrpc: '2.0'; id: JsonRpcId; result?: unknown; error?: { code: number; message: string; data?: unknown } };

const INSTRUCTIONS =
  'WHIN-MKT is a marketing platform. You act for one person with their own permissions. Tools that change things ' +
  '(segments_create, campaigns_draft) usually wait for approval in the WHIN-MKT Inbox: tell the person so. Nothing ' +
  'is ever sent, spent or published from here; consent and the Compliance guard always apply.';

@Injectable()
export class McpService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Counts the request against the address's limit (before the token is known; 429 over it). */
  async limitAddress(address: string | null): Promise<void> {
    await checkLimits(this.database.pool, [{ key: `mcp-ip:${address ?? 'unknown'}`, max: MCP_LIMITS.perAddress, seconds: MCP_LIMITS.seconds }]);
  }

  async limitToken(tokenId: string): Promise<void> {
    await checkLimits(this.database.pool, [{ key: `mcp:${tokenId}`, max: MCP_LIMITS.perToken, seconds: MCP_LIMITS.seconds }]);
  }

  /** The tools this person may use with this token: the assistant's, their permission, the token's scope. */
  tools(person: TokenPerson): AgentTool[] {
    return this.registry
      .forAgent(ASSISTANT)
      .filter((tool) => person.company.permissions.includes(tool.permission) && roleHas(AGENT_ROLE, tool.permission))
      .filter((tool) => person.scope === 'write' || tool.kind === 'read')
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One JSON-RPC message; null for a notification (no answer). */
  async handle(person: TokenPerson, message: JsonRpcRequest): Promise<JsonRpcAnswer | null> {
    const isNotification = message.id === undefined;
    const id: JsonRpcId = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;
    const fail = (code: number, text: string, data?: unknown): JsonRpcAnswer => ({ jsonrpc: '2.0', id, error: { code, message: text, ...(data !== undefined && { data }) } });
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(-32600, 'Invalid request');
    if (isNotification) return null;
    if (message.id !== null && id === null) return fail(-32600, 'Invalid request id');
    const params = (typeof message.params === 'object' && message.params !== null && !Array.isArray(message.params) ? message.params : {}) as Record<string, unknown>;
    switch (message.method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        const version = (PROTOCOL_VERSIONS as readonly unknown[]).includes(asked) ? (asked as string) : PROTOCOL_VERSIONS[0];
        return { jsonrpc: '2.0', id, result: { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: this.tools(person).map((tool) => ({
              name: mcpName(tool.name),
              title: tool.name,
              description: `${tool.description}${tool.kind === 'write' ? ' Changes data: usually waits for approval in the WHIN-MKT Inbox.' : ''}`,
              inputSchema: tool.inputSchema,
              annotations: { readOnlyHint: tool.kind === 'read', destructiveHint: false, openWorldHint: false },
            })),
          },
        };
      case 'tools/call':
        return { jsonrpc: '2.0', id, result: await this.call(person, params) };
      default:
        return fail(-32601, 'Method not found');
    }
  }

  /** tools/call: through the agent runtime; the answer is the outcome and the tool's result as text. */
  private async call(person: TokenPerson, params: Record<string, unknown>) {
    const asked = typeof params.name === 'string' ? params.name.slice(0, 80) : '';
    const input = (typeof params.arguments === 'object' && params.arguments !== null && !Array.isArray(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
    const allowed = this.tools(person);
    const tool = allowed.find((item) => mcpName(item.name) === asked);
    const { company, language } = person;
    if (!tool) {
      // Unknown, outside the token's scope, or not allowed for this person: refused and audited.
      await this.refused(person, asked, 'tool_not_allowed', input, null);
      return text({ outcome: 'refused', code: 'tool_not_allowed', message: 'This tool does not exist or is not allowed for you with this token.' }, true);
    }
    try {
      const result = await this.agents.assistantCall(company, language, tool.name, input, allowed.map((item) => item.name));
      if (result.outcome === 'refused') await this.refused(person, tool.name, result.code ?? 'refused', input, result.runId);
      const body: Record<string, unknown> = { outcome: result.outcome };
      if (result.code) body.code = result.code;
      if (result.code) body.message = messageIn(result.code, language);
      if (result.outcome === 'approval_requested') body.note = 'Nothing has changed yet: the request waits in the WHIN-MKT Inbox for someone to approve it.';
      if (result.outcome === 'suggested') body.note = 'The assistant is set to "Suggest only": nothing was changed.';
      if (result.inboxRequestId) body.inboxRequestId = result.inboxRequestId;
      if (result.output !== undefined) body.result = result.output;
      return text(body, result.outcome === 'refused');
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        await this.refused(person, tool.name, error.code, input, null);
        return text({ outcome: 'refused', code: error.code, message: messageIn(error.code, language) }, true);
      }
      throw error;
    }
  }

  /** A refused call is audited too (an executed or approval-requested one already is, by the runtime). */
  private async refused(person: TokenPerson, tool: string, reason: string, input: Record<string, unknown>, runId: string | null): Promise<void> {
    const { company } = person;
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, {
        action: 'refuse',
        record: { type: 'agent_run', id: runId, label: tool || '(none)' },
        after: { tool, reason, via: 'assistant', input: JSON.stringify(maskPersonalData(input)).slice(0, 2000) },
        actor: asAgent(AGENTS[ASSISTANT].name, { id: company.userId, name: company.userName }),
      }),
    );
  }
}

function text(body: Record<string, unknown>, isError: boolean) {
  return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }], structuredContent: body, isError };
}
