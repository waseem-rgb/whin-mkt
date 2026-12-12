// M02-04: the tool registry. An agent can only ever act through a registered tool; the runtime
// checks, in code and never in the prompt: the agent may use the tool, the person it works for has
// the tool's permission AND the AI agent role allows it, the input matches the tool's schema, the
// per-call limits (sends, spend) and the agent's daily caps, and the agent's autonomy.
import { Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { Language } from '../../errors/messages.js';
import type { Permission } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import type { ActionType } from './action-policy.js';
import type { AgentKey } from './agents.js';

export type JsonSchema = {
  type?: 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: unknown[];
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  description?: string;
};

export type ToolContext = {
  /** The company and the person the agent works for (their permissions). */
  company: CompanyContext;
  agent: AgentKey;
  language: Language;
  runId: string | null;
  /** M29-08: an undo runs inside the transaction that marks the step undone. */
  client?: pg.PoolClient;
};

/** What one call would send and spend (spend: a decimal string in the company's currency). */
export type ToolUsage = { sends?: number; spend?: string };

export type AgentTool<Input = Record<string, unknown>> = {
  name: string;
  /** One line for the model. */
  description: string;
  /**
   * M01-07: a longer description built per run (e.g. the rule format with this company's custom
   * fields), added after the one line. Only for the agents listed in agentScope.
   */
  describe?: (context: ToolContext) => Promise<string>;
  /** The agents that may use it. */
  agentScope: readonly AgentKey[];
  permission: Permission;
  /** read: looks things up (no side effects). write: changes data, contacts customers or spends; obeys autonomy. */
  kind: 'read' | 'write';
  /**
   * M29-07: what kind of action it is, for the company's policy (auto / ask / never). Default:
   * reads "read"; writes "send" or "spend" by their limits, else "data_change".
   */
  actionType?: ActionType;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  /** The most one call may send or spend. Enforced by the runtime, whatever the model asks. */
  limits?: { sends?: number; spend?: string };
  /**
   * What one call would send and spend; checked against the limits, the policy's spend line, the
   * approval limits and the agent's daily caps. M29 fix: may look things up (e.g. today's budgets).
   */
  usage?: (input: Input, context: ToolContext) => ToolUsage | Promise<ToolUsage>;
  /** Dry run of a write tool: what it would do (no side effects). */
  preview?: (input: Input) => unknown;
  handler: (context: ToolContext, input: Input) => Promise<unknown>;
  /**
   * M29-08: what undoing a call that ran needs, from its input and output (ids and values that are
   * not personal data); kept on the step. Only for tools that can be undone.
   */
  undoData?: (input: Input, output: unknown) => unknown;
  /** M29-08: undoes a call that ran (refuses with an ApiError when what it made has changed since). */
  undo?: (context: ToolContext, data: unknown) => Promise<unknown>;
};

const NAME = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;

@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();

  register<Input>(tool: AgentTool<Input>): void {
    if (!NAME.test(tool.name)) throw new Error(`Tool name "${tool.name}" must look like area.action`);
    if (this.tools.has(tool.name)) throw new Error(`Tool "${tool.name}" is registered twice`);
    if (tool.inputSchema.type !== 'object') throw new Error(`Tool "${tool.name}" needs an object input schema`);
    this.tools.set(tool.name, tool as unknown as AgentTool);
  }

  /** Tests only. */
  unregister(name: string): void {
    this.tools.delete(name);
  }

  get(name: string): AgentTool | undefined {
    return this.tools.get(name);
  }

  /** M29-08: every registered tool (the tool catalogue). */
  all(): AgentTool[] {
    return [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  forAgent(agent: AgentKey): AgentTool[] {
    return [...this.tools.values()].filter((tool) => tool.agentScope.includes(agent));
  }
}

export type SchemaIssue = { path: string; expected: string; received: string };

const received = (value: unknown) => {
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

/** What a schema expects, in a few words ("an object with version, root"). */
function expectedOf(schema: JsonSchema): string {
  if (schema.enum) return `one of ${schema.enum.map((item) => JSON.stringify(item)).join(', ')}`;
  switch (schema.type) {
    case 'object':
      return schema.required?.length ? `an object with ${schema.required.join(', ')}` : 'an object';
    case 'array':
      return schema.maxItems !== undefined ? `an array of at most ${schema.maxItems} items` : 'an array';
    case 'string':
      return schema.maxLength !== undefined ? `a string of at most ${schema.maxLength} characters` : 'a string';
    case 'integer':
    case 'number':
      return `${schema.type === 'integer' ? 'a whole number' : 'a number'}${schema.minimum !== undefined ? ` ≥ ${schema.minimum}` : ''}${schema.maximum !== undefined ? ` ≤ ${schema.maximum}` : ''}`;
    case 'boolean':
      return 'true or false';
    default:
      return 'something else';
  }
}

/**
 * M01-07: the problems of `value` against a (small) JSON Schema, each with its path, what was
 * expected and what was received (handed back to the model so it can correct itself); [] when it matches.
 */
export function schemaIssues(schema: JsonSchema, value: unknown, path = 'input'): SchemaIssue[] {
  const issue = (expected = expectedOf(schema), got: unknown = value): SchemaIssue[] => [{ path, expected: schema.description ? `${expected} (${schema.description})` : expected, received: received(got) }];
  if (schema.enum && !schema.enum.includes(value)) return issue();
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return issue();
      const record = value as Record<string, unknown>;
      const problems: SchemaIssue[] = [];
      for (const key of schema.required ?? []) if (record[key] === undefined) problems.push({ path: `${path}.${key}`, expected: schema.properties?.[key] ? expectedOf(schema.properties[key]) : 'a value', received: 'nothing' });
      for (const [key, item] of Object.entries(record)) {
        const inner = schema.properties?.[key];
        if (inner) problems.push(...schemaIssues(inner, item, `${path}.${key}`));
        else if (schema.additionalProperties === false) problems.push({ path: `${path}.${key}`, expected: `no "${key}"; allowed: ${Object.keys(schema.properties ?? {}).join(', ')}`, received: received(item) });
      }
      return problems;
    }
    case 'array':
      if (!Array.isArray(value) || (schema.maxItems !== undefined && value.length > schema.maxItems)) return issue();
      return schema.items ? value.flatMap((item, index) => schemaIssues(schema.items!, item, `${path}[${index}]`)) : [];
    case 'string':
      return typeof value === 'string' && (schema.maxLength === undefined || value.length <= schema.maxLength) ? [] : issue();
    case 'integer':
    case 'number': {
      const ok = typeof value === 'number' && Number.isFinite(value) && (schema.type === 'number' || Number.isInteger(value));
      return ok && (schema.minimum === undefined || (value as number) >= schema.minimum) && (schema.maximum === undefined || (value as number) <= schema.maximum) ? [] : issue();
    }
    case 'boolean':
      return typeof value === 'boolean' ? [] : issue();
    default:
      return [];
  }
}

/** The paths of the problems of `value` against a (small) JSON Schema; [] when it matches. */
export function schemaProblems(schema: JsonSchema, value: unknown, path = 'input'): string[] {
  return schemaIssues(schema, value, path).map((issue) => issue.path);
}
