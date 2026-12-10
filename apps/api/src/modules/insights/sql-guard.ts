// M25-03 (WD-239): the checker every Ask your data query passes before it may run, whether the
// semantic layer composed it or the AI wrote it. It allows exactly one read-only question about
// the insights views:
//  - one statement, starting with SELECT or WITH (a trailing ";" is dropped; any other is refused);
//  - no comments, quoted identifiers, dollar quotes, backslashes or "&" (no hidden text);
//  - no word that changes data, structure, rights or settings (INSERT, UPDATE, DELETE, DROP,
//    CREATE, ALTER, GRANT, SET, COPY, CALL, DO, LOCK, INTO, FOR UPDATE, TABLE …);
//  - no system catalogs (pg_*, information_schema, oid/reg* types) and no schema but insights;
//  - functions only from a short list (counting, rounding, dates, text), so nothing like
//    set_config, pg_sleep, dblink or query_to_xml can run.
// The database is the second wall: the query runs as whinmkt_insights in a read-only transaction
// with row-level security (insights-query.ts). The composed query's $n values are allowed only
// when the caller says so (the semantic layer's own parameters); AI-written SQL has none.

export const INSIGHTS_VIEWS = ['leads', 'spend', 'email_messages', 'whatsapp_messages', 'campaigns', 'brands'] as const;
export const MAX_SQL_LENGTH = 4000;

export type SqlRefusal =
  | 'empty'
  | 'too_long'
  | 'not_select'
  | 'multiple_statements'
  | 'comment'
  | 'hidden_text'
  | 'parameter'
  | 'forbidden_word'
  | 'forbidden_function'
  | 'forbidden_type'
  | 'system_catalog'
  | 'relation_not_allowed'
  | 'unbalanced';

export type SqlCheck = { ok: true; sql: string; views: string[] } | { ok: false; reason: SqlRefusal; detail: string };

const FORBIDDEN_WORDS = new Set([
  'insert', 'update', 'delete', 'merge', 'upsert', 'create', 'alter', 'drop', 'truncate', 'grant', 'revoke', 'copy', 'call', 'do', 'execute', 'exec',
  'lock', 'set', 'reset', 'show', 'vacuum', 'analyze', 'analyse', 'listen', 'notify', 'unlisten', 'prepare', 'deallocate', 'refresh', 'security',
  'comment', 'cluster', 'reindex', 'discard', 'load', 'import', 'into', 'returning', 'for', 'nowait', 'skip', 'checkpoint', 'begin', 'commit',
  'rollback', 'savepoint', 'release', 'start', 'transaction', 'declare', 'fetch', 'move', 'close', 'table', 'function', 'procedure', 'trigger',
  'role', 'user', 'session', 'authorization', 'owner', 'policy', 'rule', 'extension', 'server', 'publication', 'subscription', 'tablespace',
  'sequence', 'schema', 'database', 'system', 'current_user', 'session_user', 'current_role', 'oid', 'ctid', 'xmin', 'xmax', 'cmin', 'cmax', 'tableoid',
]);

const ALLOWED_FUNCTIONS = new Set([
  'count', 'sum', 'avg', 'min', 'max', 'round', 'trunc', 'ceil', 'ceiling', 'floor', 'abs', 'sign', 'coalesce', 'nullif', 'greatest', 'least',
  'date_trunc', 'date_part', 'extract', 'to_char', 'age', 'now', 'lower', 'upper', 'trim', 'btrim', 'ltrim', 'rtrim', 'length', 'left', 'right',
  'concat', 'replace', 'initcap', 'cast', 'stddev', 'stddev_samp', 'stddev_pop', 'variance', 'percentile_cont', 'percentile_disc', 'mode',
  'bool_and', 'bool_or', 'every', 'string_agg', 'array_agg', 'row_number', 'rank', 'dense_rank', 'percent_rank', 'cume_dist', 'ntile',
  'lag', 'lead', 'first_value', 'last_value', 'nth_value', 'make_date', 'date_bin', 'timezone',
]);

/** Keywords that may stand right before "(" (they are not calls). */
const KEYWORDS_BEFORE_PAREN = new Set([
  'select', 'from', 'where', 'and', 'or', 'not', 'in', 'exists', 'any', 'all', 'some', 'as', 'filter', 'over', 'join', 'on', 'using', 'lateral',
  'values', 'when', 'then', 'else', 'case', 'by', 'having', 'distinct', 'group', 'union', 'intersect', 'except', 'between', 'limit', 'offset',
  'with', 'zone', 'is', 'like', 'ilike', 'numeric', 'decimal', 'varchar', 'char', 'interval', 'within', 'partition', 'rows', 'range', 'array',
]);

const ALLOWED_TYPES = new Set(['int', 'integer', 'bigint', 'smallint', 'numeric', 'decimal', 'text', 'varchar', 'char', 'date', 'timestamp', 'timestamptz', 'boolean', 'bool', 'float', 'real', 'double', 'interval', 'time', 'uuid']);

/** Every schema of the database: a name before "." that is one of these must be insights. */
const SCHEMAS = new Set([
  'ads', 'ai', 'analytics', 'app', 'audit', 'autopilot', 'campaigns', 'contacts', 'content', 'email', 'events', 'forms', 'identity', 'inbox',
  'information_schema', 'insights', 'integrations', 'journeys', 'leads', 'loyalty', 'messaging', 'notices', 'pages', 'pg_catalog', 'pg_toast', 'pipeline',
  'planning', 'platform', 'predict', 'privacy', 'prospects', 'public', 'push', 'sales', 'scoring', 'segments', 'seo', 'social', 'spend', 'surveys',
  'tenant', 'tracking',
]);

type Token = { kind: 'word' | 'number' | 'string' | 'param' | 'punct'; text: string };

function tokenize(sql: string, allowParams: boolean): Token[] | { reason: SqlRefusal; detail: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    if ((char === '-' && next === '-') || (char === '/' && next === '*')) return { reason: 'comment', detail: char + next };
    if (char === '"' || char === '\\' || char === '&' || char === '`') return { reason: 'hidden_text', detail: char };
    if (char === '$') {
      const match = /^\$(\d{1,3})/.exec(sql.slice(i));
      if (!allowParams || !match) return { reason: match ? 'parameter' : 'hidden_text', detail: '$' };
      tokens.push({ kind: 'param', text: match[0] });
      i += match[0].length;
      continue;
    }
    if (char === "'") {
      let j = i + 1;
      let text = '';
      for (;;) {
        if (j >= sql.length) return { reason: 'unbalanced', detail: "'" };
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            text += "'";
            j += 2;
            continue;
          }
          break;
        }
        text += sql[j];
        j += 1;
      }
      tokens.push({ kind: 'string', text });
      i = j + 1;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i));
    if (word) {
      tokens.push({ kind: 'word', text: word[0].toLowerCase() });
      i += word[0].length;
      continue;
    }
    const number = /^\d+(\.\d+)?/.exec(sql.slice(i));
    if (number) {
      tokens.push({ kind: 'number', text: number[0] });
      i += number[0].length;
      continue;
    }
    // Two-character operators first.
    const two = sql.slice(i, i + 2);
    if (['::', '<=', '>=', '<>', '!=', '||'].includes(two)) {
      tokens.push({ kind: 'punct', text: two });
      i += 2;
      continue;
    }
    if ('(),.;*+-/<>=%[]'.includes(char)) {
      tokens.push({ kind: 'punct', text: char });
      i += 1;
      continue;
    }
    return { reason: 'hidden_text', detail: char };
  }
  return tokens;
}

/** Checks one query. `allowParams`: the semantic layer's own $1… values (never for AI-written SQL). */
export function checkSql(input: string, options: { allowParams?: boolean } = {}): SqlCheck {
  const refuse = (reason: SqlRefusal, detail = ''): SqlCheck => ({ ok: false, reason, detail });
  let sql = input.trim();
  if (!sql) return refuse('empty');
  if (sql.length > MAX_SQL_LENGTH) return refuse('too_long');
  // A backslash anywhere (also inside a string: E'' escapes) is never needed.
  if (sql.includes('\\')) return refuse('hidden_text', '\\');
  const tokens = tokenize(sql, options.allowParams === true);
  if (!Array.isArray(tokens)) return refuse(tokens.reason, tokens.detail);
  // One trailing ";" is allowed and dropped; any other ends the statement early.
  const semicolons = tokens.filter((token) => token.kind === 'punct' && token.text === ';').length;
  if (semicolons > 1 || (semicolons === 1 && tokens.at(-1)!.text !== ';')) return refuse('multiple_statements', ';');
  if (semicolons === 1) {
    tokens.pop();
    sql = sql.replace(/;\s*$/, '');
  }
  if (!tokens.length) return refuse('empty');
  if (tokens[0]!.kind !== 'word' || !['select', 'with'].includes(tokens[0]!.text)) return refuse('not_select', tokens[0]!.text);

  let depth = 0;
  const views = new Set<string>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const after = tokens[index + 1];
    const before = tokens[index - 1];
    if (token.kind === 'punct') {
      if (token.text === '(') depth += 1;
      if (token.text === ')') depth -= 1;
      if (depth < 0) return refuse('unbalanced', ')');
      continue;
    }
    if (token.kind !== 'word') continue;
    const word = token.text;
    if (word.startsWith('pg_') || word === 'information_schema' || word.startsWith('lo_') || word === 'dblink' || /^reg[a-z]*$/.test(word) || word.startsWith('txid')) return refuse('system_catalog', word);
    if (FORBIDDEN_WORDS.has(word)) return refuse('forbidden_word', word);
    // A type after "::" must be a plain one.
    if (before?.kind === 'punct' && before.text === '::' && !ALLOWED_TYPES.has(word)) return refuse('forbidden_type', word);
    // schema.relation (and alias.column): a known schema must be insights, with one of its views.
    if (after?.kind === 'punct' && after.text === '.' && !(before?.kind === 'punct' && before.text === '.')) {
      const name = tokens[index + 2];
      if (SCHEMAS.has(word)) {
        if (word !== 'insights') return refuse('relation_not_allowed', word);
        if (!name || name.kind !== 'word' || !(INSIGHTS_VIEWS as readonly string[]).includes(name.text)) return refuse('relation_not_allowed', `insights.${name?.text ?? ''}`);
        views.add(name.text);
      }
      // A third part (db.schema.table) is never needed.
      if (tokens[index + 3]?.text === '.') return refuse('relation_not_allowed', word);
    }
    // A call: the word right before "(" (not a column after ".").
    if (after?.kind === 'punct' && after.text === '(' && !(before?.kind === 'punct' && before.text === '.') && !KEYWORDS_BEFORE_PAREN.has(word) && !ALLOWED_FUNCTIONS.has(word)) {
      // A CTE's name is followed by AS (, not by (; a column list after a CTE name is refused too.
      return refuse('forbidden_function', word);
    }
    if (after?.kind === 'punct' && after.text === '(' && before?.kind === 'punct' && before.text === '.') return refuse('forbidden_function', word);
  }
  if (depth !== 0) return refuse('unbalanced', '(');
  // Unqualified names resolve in the insights schema only (the runner sets search_path).
  for (const token of tokens) if (token.kind === 'word' && (INSIGHTS_VIEWS as readonly string[]).includes(token.text)) views.add(token.text);
  return { ok: true, sql, views: [...views] };
}
