// M02-04: the tool registry. An agent can only ever act through a registered tool; the runtime
// checks, in code and never in the prompt: the agent may use the tool, the person it works for has
// the tool's permission AND the AI agent role allows it, the input matches the tool's schema, the
// per-call limits (sends, spend) and the agent's daily caps, and the agent's autonomy.
import { Injectable } from '@nestjs/common';
import type { Language } from '../../errors/messages.js';
import type { Permission } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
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
};

/** What one call would send and spend (spend: a decimal string in the company's currency). */
export type ToolUsage = { sends?: number; spend?: string };

export type AgentTool<Input = Record<string, unknown>> = {
  name: string;
  /** One line for the model. */
  description: string;
  /** The agents that may use it. */
  agentScope: readonly AgentKey[];
  permission: Permission;
  /** read: looks things up (no side effects). write: changes data, contacts customers or spends; obeys autonomy. */
  kind: 'read' | 'write';
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  /** The most one call may send or spend. Enforced by the runtime, whatever the model asks. */
  limits?: { sends?: number; spend?: string };
  usage?: (input: Input) => ToolUsage;
  /** Dry run of a write tool: what it would do (no side effects). */
  preview?: (input: Input) => unknown;
  handler: (context: ToolContext, input: Input) => Promise<unknown>;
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

  forAgent(agent: AgentKey): AgentTool[] {
    return [...this.tools.values()].filter((tool) => tool.agentScope.includes(agent));
  }
}

/** The problems of `value` against a (small) JSON Schema; [] when it matches. */
export function schemaProblems(schema: JsonSchema, value: unknown, path = 'input'): string[] {
  if (schema.enum && !schema.enum.includes(value)) return [path];
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [path];
      const record = value as Record<string, unknown>;
      const problems: string[] = [];
      for (const key of schema.required ?? []) if (record[key] === undefined) problems.push(`${path}.${key}`);
      for (const [key, item] of Object.entries(record)) {
        const inner = schema.properties?.[key];
        if (inner) problems.push(...schemaProblems(inner, item, `${path}.${key}`));
        else if (schema.additionalProperties === false) problems.push(`${path}.${key}`);
      }
      return problems;
    }
    case 'array':
      if (!Array.isArray(value) || (schema.maxItems !== undefined && value.length > schema.maxItems)) return [path];
      return schema.items ? value.flatMap((item, index) => schemaProblems(schema.items!, item, `${path}[${index}]`)) : [];
    case 'string':
      return typeof value === 'string' && (schema.maxLength === undefined || value.length <= schema.maxLength) ? [] : [path];
    case 'integer':
    case 'number': {
      const ok = typeof value === 'number' && Number.isFinite(value) && (schema.type === 'number' || Number.isInteger(value));
      return ok && (schema.minimum === undefined || (value as number) >= schema.minimum) && (schema.maximum === undefined || (value as number) <= schema.maximum) ? [] : [path];
    }
    case 'boolean':
      return typeof value === 'boolean' ? [] : [path];
    default:
      return [];
  }
}
