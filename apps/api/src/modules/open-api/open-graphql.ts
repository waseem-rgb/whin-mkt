// M22-09: a small, read-only GraphQL for the public API. It reads one query (no mutations, no
// subscriptions, no fragments, no introspection: the schema is published as SDL), checks every field
// against the schema below, the depth (at most 4) and the cost (lists count by their size), then
// resolves the root fields with the same services, scopes and company checks as the REST routes.

export const MAX_DEPTH = 4;
export const MAX_COST = 5000;
export const MAX_QUERY_LENGTH = 10_000;

type Scalar = 'ID' | 'String' | 'Int' | 'Boolean';
type FieldDef = { type: string; list?: boolean; args?: Record<string, { type: Scalar; required?: boolean }>; size?: (args: Record<string, unknown>) => number };
type TypeDef = Record<string, FieldDef>;

/** The schema: what may be asked for and how each answer looks. */
export const TYPES: Record<string, TypeDef> = {
  Query: {
    contacts: { type: 'ContactPage', args: { first: { type: 'Int' }, after: { type: 'String' }, q: { type: 'String' } }, size: (args) => pageSize(args.first) },
    contact: { type: 'Contact', args: { id: { type: 'ID', required: true } } },
    segments: { type: 'Segment', list: true, args: { kind: { type: 'String' } }, size: () => 50 },
    campaigns: { type: 'Campaign', list: true, args: { status: { type: 'String' }, q: { type: 'String' } }, size: () => 50 },
  },
  ContactPage: { items: { type: 'Contact', list: true }, nextCursor: { type: 'String' }, total: { type: 'Int' } },
  Contact: {
    id: { type: 'ID' },
    firstName: { type: 'String' },
    lastName: { type: 'String' },
    displayName: { type: 'String' },
    email: { type: 'String' },
    phone: { type: 'String' },
    city: { type: 'String' },
    country: { type: 'String' },
    companyName: { type: 'String' },
    source: { type: 'String' },
    status: { type: 'String' },
    tags: { type: 'String', list: true },
    consents: { type: 'Consent', list: true, size: () => 8 },
    createdAt: { type: 'String' },
    updatedAt: { type: 'String' },
  },
  Consent: { purpose: { type: 'String' }, status: { type: 'String' } },
  Segment: { id: { type: 'ID' }, kind: { type: 'String' }, name: { type: 'String' }, description: { type: 'String' }, memberCount: { type: 'Int' }, status: { type: 'String' }, refreshedAt: { type: 'String' } },
  Campaign: { id: { type: 'ID' }, name: { type: 'String' }, status: { type: 'String' }, channels: { type: 'String', list: true }, startsOn: { type: 'String' }, endsOn: { type: 'String' }, brandName: { type: 'String' }, updatedAt: { type: 'String' } },
};
const SCALARS = new Set(['ID', 'String', 'Int', 'Boolean']);

export function pageSize(first: unknown): number {
  return typeof first === 'number' && Number.isInteger(first) ? Math.min(Math.max(first, 1), 100) : 20;
}

/** The schema as SDL (GET /v1/open/graphql/schema). */
export function schemaSdl(): string {
  const lines: string[] = ['# WHIN-MKT public API v1: read-only. Scopes: contacts, contact → contacts:read; segments → segments:read; campaigns → campaigns:read.', `# Limits: depth ${MAX_DEPTH}, cost ${MAX_COST} (a list counts as its size times its fields).`, ''];
  for (const [name, fields] of Object.entries(TYPES)) {
    lines.push(`type ${name} {`);
    for (const [field, def] of Object.entries(fields)) {
      const args = def.args ? `(${Object.entries(def.args).map(([arg, spec]) => `${arg}: ${spec.type}${spec.required ? '!' : ''}`).join(', ')})` : '';
      lines.push(`  ${field}${args}: ${def.list ? `[${def.type}!]!` : def.type}`);
    }
    lines.push('}', '');
  }
  return lines.join('\n');
}

export class GraphqlError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ parsing

export type Selection = { alias: string; name: string; args: Record<string, unknown>; selections: Selection[] | null };
type Token = { kind: 'punct' | 'name' | 'string' | 'number' | 'var'; value: string };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i]!;
    if (/[\s,﻿]/.test(char)) {
      i += 1;
    } else if (char === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if ('{}():!=[]'.includes(char)) {
      tokens.push({ kind: 'punct', value: char });
      i += 1;
    } else if (char === '.' ) {
      throw new GraphqlError('Fragments are not supported', 'GRAPHQL_VALIDATION_FAILED');
    } else if (char === '$') {
      const match = /^\$([_A-Za-z][_0-9A-Za-z]*)/.exec(text.slice(i));
      if (!match) throw new GraphqlError('Bad variable', 'GRAPHQL_PARSE_FAILED');
      tokens.push({ kind: 'var', value: match[1]! });
      i += match[0].length;
    } else if (char === '"') {
      let j = i + 1;
      let value = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') {
          const next = text[j + 1];
          const map: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', n: '\n', t: '\t' };
          if (next === undefined || !(next in map)) throw new GraphqlError('Bad string', 'GRAPHQL_PARSE_FAILED');
          value += map[next];
          j += 2;
        } else {
          if (text[j] === '\n') throw new GraphqlError('Bad string', 'GRAPHQL_PARSE_FAILED');
          value += text[j];
          j += 1;
        }
      }
      if (j >= text.length) throw new GraphqlError('Unterminated string', 'GRAPHQL_PARSE_FAILED');
      tokens.push({ kind: 'string', value });
      i = j + 1;
    } else if (/[-0-9]/.test(char)) {
      const match = /^-?\d+(\.\d+)?/.exec(text.slice(i));
      if (!match) throw new GraphqlError('Bad number', 'GRAPHQL_PARSE_FAILED');
      tokens.push({ kind: 'number', value: match[0] });
      i += match[0].length;
    } else if (/[_A-Za-z]/.test(char)) {
      const match = /^[_A-Za-z][_0-9A-Za-z]*/.exec(text.slice(i))!;
      tokens.push({ kind: 'name', value: match[0] });
      i += match[0].length;
    } else {
      throw new GraphqlError(`Unexpected character "${char}"`, 'GRAPHQL_PARSE_FAILED');
    }
  }
  return tokens;
}

/** Reads the query into its root selections; variables are put in place. */
export function parseQuery(text: unknown, variables: unknown): Selection[] {
  if (typeof text !== 'string' || !text.trim()) throw new GraphqlError('Send a query', 'GRAPHQL_PARSE_FAILED');
  if (text.length > MAX_QUERY_LENGTH) throw new GraphqlError('The query is too long', 'GRAPHQL_VALIDATION_FAILED');
  const vars = variables && typeof variables === 'object' && !Array.isArray(variables) ? (variables as Record<string, unknown>) : {};
  const tokens = tokenize(text);
  let at = 0;
  const peek = () => tokens[at];
  const next = () => {
    const token = tokens[at];
    if (!token) throw new GraphqlError('Unexpected end of the query', 'GRAPHQL_PARSE_FAILED');
    at += 1;
    return token;
  };
  const expect = (value: string) => {
    const token = next();
    if (token.kind !== 'punct' || token.value !== value) throw new GraphqlError(`Expected "${value}"`, 'GRAPHQL_PARSE_FAILED');
  };
  const isPunct = (value: string) => peek()?.kind === 'punct' && peek()!.value === value;

  const first = peek();
  if (first?.kind === 'name') {
    if (first.value === 'mutation' || first.value === 'subscription') throw new GraphqlError('Only read-only queries are allowed', 'GRAPHQL_READ_ONLY');
    if (first.value === 'fragment') throw new GraphqlError('Fragments are not supported', 'GRAPHQL_VALIDATION_FAILED');
    if (first.value !== 'query') throw new GraphqlError(`Unexpected "${first.value}"`, 'GRAPHQL_PARSE_FAILED');
    next();
    if (peek()?.kind === 'name') next();
    if (isPunct('(')) {
      // Variable definitions: read and checked against what was sent (types are checked per argument).
      next();
      while (!isPunct(')')) {
        const variable = next();
        if (variable.kind !== 'var') throw new GraphqlError('Expected a variable', 'GRAPHQL_PARSE_FAILED');
        expect(':');
        let depth = 0;
        for (;;) {
          const token = next();
          if (token.kind === 'punct' && token.value === '[') depth += 1;
          else if (token.kind === 'punct' && token.value === ']') depth -= 1;
          else if (token.kind !== 'name' && !(token.kind === 'punct' && token.value === '!')) throw new GraphqlError('Bad variable type', 'GRAPHQL_PARSE_FAILED');
          if (depth === 0 && !isPunct('!') && !isPunct(']')) break;
        }
        if (isPunct('=')) {
          next();
          const fallback = value();
          if (!(variable.value in vars)) vars[variable.value] = fallback;
        }
      }
      expect(')');
    }
  }

  function value(): unknown {
    const token = next();
    if (token.kind === 'string') return token.value;
    if (token.kind === 'number') return Number(token.value);
    if (token.kind === 'var') return vars[token.value] ?? null;
    if (token.kind === 'name') {
      if (token.value === 'true') return true;
      if (token.value === 'false') return false;
      if (token.value === 'null') return null;
      return token.value;
    }
    throw new GraphqlError('Lists and objects are not accepted as arguments', 'GRAPHQL_VALIDATION_FAILED');
  }

  function selectionSet(): Selection[] {
    expect('{');
    const out: Selection[] = [];
    while (!isPunct('}')) {
      const nameToken = next();
      if (nameToken.kind !== 'name') throw new GraphqlError('Expected a field', 'GRAPHQL_PARSE_FAILED');
      let alias = nameToken.value;
      let name = nameToken.value;
      if (isPunct(':')) {
        next();
        const real = next();
        if (real.kind !== 'name') throw new GraphqlError('Expected a field', 'GRAPHQL_PARSE_FAILED');
        name = real.value;
      }
      const args: Record<string, unknown> = {};
      if (isPunct('(')) {
        next();
        while (!isPunct(')')) {
          const arg = next();
          if (arg.kind !== 'name') throw new GraphqlError('Expected an argument', 'GRAPHQL_PARSE_FAILED');
          expect(':');
          args[arg.value] = value();
        }
        expect(')');
      }
      out.push({ alias, name, args, selections: isPunct('{') ? selectionSet() : null });
    }
    expect('}');
    if (!out.length) throw new GraphqlError('Empty selection', 'GRAPHQL_PARSE_FAILED');
    return out;
  }

  const root = selectionSet();
  if (at !== tokens.length) throw new GraphqlError('Send one query only', 'GRAPHQL_VALIDATION_FAILED');
  return root;
}

// ------------------------------------------------------------------ checking

/** Checks fields, arguments, depth and cost; returns the cost. */
export function validate(selections: Selection[], typeName = 'Query', depth = 1): number {
  // The depth first, over the whole query, before any field is looked at.
  if (depth === 1 && depthOf(selections) > MAX_DEPTH) throw new GraphqlError(`The query is deeper than ${MAX_DEPTH} levels`, 'GRAPHQL_DEPTH_LIMIT');
  if (depth > MAX_DEPTH) throw new GraphqlError(`The query is deeper than ${MAX_DEPTH} levels`, 'GRAPHQL_DEPTH_LIMIT');
  const type = TYPES[typeName]!;
  const aliases = new Set<string>();
  let cost = 0;
  for (const selection of selections) {
    if (aliases.has(selection.alias)) throw new GraphqlError(`"${selection.alias}" is asked for twice`, 'GRAPHQL_VALIDATION_FAILED');
    aliases.add(selection.alias);
    if (selection.name === '__typename') {
      cost += 1;
      continue;
    }
    if (selection.name.startsWith('__')) throw new GraphqlError('Introspection is not available: see GET /v1/open/graphql/schema', 'GRAPHQL_VALIDATION_FAILED');
    const field = type[selection.name];
    if (!field) throw new GraphqlError(`${typeName} has no field "${selection.name}"`, 'GRAPHQL_VALIDATION_FAILED');
    for (const [arg, given] of Object.entries(selection.args)) {
      const spec = field.args?.[arg];
      if (!spec) throw new GraphqlError(`"${selection.name}" has no argument "${arg}"`, 'GRAPHQL_VALIDATION_FAILED');
      const ok = given === null ? !spec.required : spec.type === 'Int' ? Number.isInteger(given) : spec.type === 'Boolean' ? typeof given === 'boolean' : typeof given === 'string';
      if (!ok) throw new GraphqlError(`"${arg}" must be ${spec.type}`, 'GRAPHQL_VALIDATION_FAILED');
    }
    for (const [arg, spec] of Object.entries(field.args ?? {})) if (spec.required && (selection.args[arg] === undefined || selection.args[arg] === null)) throw new GraphqlError(`"${selection.name}" needs "${arg}"`, 'GRAPHQL_VALIDATION_FAILED');
    const scalar = SCALARS.has(field.type);
    if (scalar && selection.selections) throw new GraphqlError(`"${selection.name}" has no fields`, 'GRAPHQL_VALIDATION_FAILED');
    if (!scalar && !selection.selections) throw new GraphqlError(`Choose the fields of "${selection.name}"`, 'GRAPHQL_VALIDATION_FAILED');
    const size = field.size ? field.size(selection.args) : 1;
    cost += 1 + (selection.selections ? size * validate(selection.selections, field.type, depth + 1) : 0);
    if (cost > MAX_COST) throw new GraphqlError(`The query costs more than ${MAX_COST}`, 'GRAPHQL_COST_LIMIT');
  }
  return cost;
}

function depthOf(selections: Selection[]): number {
  return 1 + Math.max(0, ...selections.map((selection) => (selection.selections ? depthOf(selection.selections) : 0)));
}

/** Picks the asked-for fields of a resolved value (aliases and __typename included). */
export function shape(value: unknown, selections: Selection[], typeName: string): unknown {
  if (value === null || value === undefined) return null;
  const source = value as Record<string, unknown>;
  const type = TYPES[typeName]!;
  const out: Record<string, unknown> = {};
  for (const selection of selections) {
    if (selection.name === '__typename') {
      out[selection.alias] = typeName;
      continue;
    }
    const field = type[selection.name]!;
    const raw = source[selection.name];
    if (!selection.selections) out[selection.alias] = raw ?? (field.list ? [] : null);
    else if (field.list) out[selection.alias] = Array.isArray(raw) ? raw.map((item) => shape(item, selection.selections!, field.type)) : [];
    else out[selection.alias] = shape(raw, selection.selections, field.type);
  }
  return out;
}
