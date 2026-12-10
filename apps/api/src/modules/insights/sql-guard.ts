// M25-03 (WD-239): the checker every Ask your data query passes before it may run, whether the
// semantic layer composed it or the AI wrote it. It allows exactly one read-only question about
// the insights views:
//  - one statement, starting with SELECT or WITH (a trailing ";" is dropped; any other is refused);
//  - no comments, quoted identifiers, dollar quotes, backslashes or "&" (no hidden text);
//  - no word that changes data, structure, rights or settings (INSERT, UPDATE, DELETE, DROP,
//    CREATE, ALTER, GRANT, SET, COPY, CALL, DO, LOCK, INTO, FOR UPDATE, TABLE …);
//  - no system catalogs (pg_*, information_schema, oid/reg* types) and no schema but insights;
//  - after FROM / JOIN (and between items of a FROM list) only an insights view, a CTE of the
//    query or a sub-query; a name before "." only insights, a view, a CTE or an alias the query
//    defines, and after it only a column of the insights views (INSIGHTS_VIEW_COLUMNS) or a
//    column the CTE / sub-query itself outputs, so `alias.function` calls (b.row_to_json) are
//    refused (fix round 1);
//  - casts ("::type" and CAST(… AS type)) only to plain types;
//  - functions only from a short list (counting, rounding, dates, text), so nothing like
//    set_config, pg_sleep, dblink or query_to_xml can run.
// The database is the second wall: the query runs as whinmkt_insights in a read-only transaction
// with row-level security (insights-query.ts). The composed query's $n values are allowed only
// when the caller says so (the semantic layer's own parameters); AI-written SQL has none.

export const INSIGHTS_VIEWS = ['leads', 'spend', 'email_messages', 'whatsapp_messages', 'campaigns', 'brands'] as const;
export type InsightsView = (typeof INSIGHTS_VIEWS)[number];

/**
 * The columns of each insights view (migration 1772400000100), the only names allowed after
 * "alias." or "view.". One place: insights-query.test.ts proves it matches the database views.
 */
export const INSIGHTS_VIEW_COLUMNS: Record<InsightsView, readonly string[]> = {
  leads: ['id', 'brand_id', 'campaign_id', 'source', 'channel', 'stage', 'status', 'created_at', 'closed_at', 'mql', 'sql', 'won', 'won_amount', 'won_currency', 'country'],
  spend: ['id', 'entry_date', 'amount', 'currency', 'channel', 'campaign_id', 'brand_id'],
  email_messages: ['id', 'brand_id', 'campaign_id', 'sent_at', 'opened', 'clicked'],
  whatsapp_messages: ['id', 'brand_id', 'campaign_id', 'created_at', 'status', 'read'],
  campaigns: ['id', 'brand_id', 'name', 'objective', 'status', 'starts_on', 'ends_on', 'budget', 'currency', 'lead_source'],
  brands: ['id', 'name', 'status'],
};
const VIEW_COLUMNS = new Set(Object.values(INSIGHTS_VIEW_COLUMNS).flat());
const isView = (word: string) => (INSIGHTS_VIEWS as readonly string[]).includes(word);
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
  | 'column_not_allowed'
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
  'with', 'zone', 'is', 'like', 'ilike', 'materialized', 'numeric', 'decimal', 'varchar', 'char', 'interval', 'within', 'partition', 'rows', 'range', 'array',
]);

const ALLOWED_TYPES = new Set(['int', 'integer', 'bigint', 'smallint', 'numeric', 'decimal', 'text', 'varchar', 'char', 'date', 'timestamp', 'timestamptz', 'boolean', 'bool', 'float', 'real', 'double', 'interval', 'time', 'uuid']);

/** Every schema of the database: a name before "." that is one of these must be insights. */
const SCHEMAS = new Set([
  'ads', 'ai', 'analytics', 'app', 'audit', 'autopilot', 'campaigns', 'contacts', 'content', 'email', 'events', 'forms', 'identity', 'inbox',
  'information_schema', 'insights', 'integrations', 'journeys', 'leads', 'loyalty', 'messaging', 'notices', 'pages', 'pg_catalog', 'pg_toast', 'pipeline',
  'planning', 'platform', 'predict', 'privacy', 'prospects', 'public', 'push', 'sales', 'scoring', 'segments', 'seo', 'social', 'spend', 'surveys',
  'tenant', 'tracking',
]);

/** Words that end a FROM list at their own depth. */
const FROM_LIST_END = new Set(['where', 'group', 'order', 'having', 'limit', 'offset', 'union', 'intersect', 'except', 'window', 'select', 'fetch']);
/** Words after a FROM item that are not its alias. */
const NOT_ALIAS = new Set([...FROM_LIST_END, 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'natural', 'on', 'using', 'lateral', 'from', 'as', 'and', 'or', 'with', 'tablesample', 'only']);
/** Calls whose own syntax uses FROM (it is not a FROM clause there). */
const FROM_IN_CALL = new Set(['extract', 'trim', 'btrim', 'ltrim', 'rtrim', 'substring', 'position', 'overlay']);

const isCatalog = (word: string) => word.startsWith('pg_') || word === 'information_schema' || word.startsWith('lo_') || word === 'dblink' || /^reg[a-z]*$/.test(word) || word.startsWith('txid');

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

  // Parentheses: each "(" with its ")" and the word it follows (a call's name, CAST, a keyword…).
  const closeOf = new Map<number, number>();
  const openerOf: (string | null)[] = [];
  {
    const stack: { index: number; opener: string | null }[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.kind === 'punct' && token.text === ')') {
        const open = stack.pop();
        if (!open) return refuse('unbalanced', ')');
        closeOf.set(open.index, index);
      }
      openerOf[index] = stack.at(-1)?.opener ?? null;
      if (token.kind === 'punct' && token.text === '(') {
        const before = tokens[index - 1];
        stack.push({ index, opener: before?.kind === 'word' ? before.text : null });
      }
    }
    if (stack.length) return refuse('unbalanced', '(');
  }
  const isWord = (index: number, text?: string) => tokens[index]?.kind === 'word' && (text === undefined || tokens[index]!.text === text);
  const isPunct = (index: number, text: string) => tokens[index]?.kind === 'punct' && tokens[index]!.text === text;

  /** The names a sub-query or CTE body outputs: each top-level select item's alias or last word. */
  const outputsOf = (open: number, close: number): Set<string> => {
    const names = new Set<string>();
    let depth = 0;
    let inList = false;
    let item: Token[] = [];
    const flush = () => {
      const as = item.map((token) => token.text).lastIndexOf('as');
      const name = as >= 0 ? item[as + 1] : item.at(-1);
      if (name?.kind === 'word') names.add(name.text);
      item = [];
    };
    for (let index = open + 1; index < close; index += 1) {
      const token = tokens[index]!;
      if (token.kind === 'punct' && token.text === '(') depth += 1;
      if (token.kind === 'punct' && token.text === ')') depth -= 1;
      if (depth === 0 && token.kind === 'word' && token.text === 'select') {
        inList = true;
        item = [];
        continue;
      }
      if (!inList) continue;
      if (depth === 0 && ((token.kind === 'word' && (token.text === 'from' || FROM_LIST_END.has(token.text))) || (token.kind === 'punct' && token.text === ','))) {
        flush();
        if (token.kind === 'word') inList = false;
        continue;
      }
      if (depth === 0 && token.kind === 'word' && token.text === 'distinct' && !item.length) continue;
      item.push(token);
    }
    if (inList) flush();
    return names;
  };

  // CTEs: "name AS [NOT] [MATERIALIZED] (" right after WITH, RECURSIVE or ",".
  const ctes = new Map<string, Set<string>>();
  for (let index = 1; index < tokens.length; index += 1) {
    if (!isWord(index) || !isWord(index + 1, 'as')) continue;
    if (!(isWord(index - 1, 'with') || isWord(index - 1, 'recursive') || isPunct(index - 1, ','))) continue;
    let open = index + 2;
    if (isWord(open, 'not')) open += 1;
    if (isWord(open, 'materialized')) open += 1;
    if (!isPunct(open, '(')) continue;
    ctes.set(tokens[index]!.text, outputsOf(open, closeOf.get(open)!));
  }

  // FROM / JOIN items: an insights view, a CTE or a sub-query, each with its alias.
  const views = new Set<string>();
  /** Names allowed before "." and, for each, the extra columns it outputs (beyond the views' columns). */
  const qualifiers = new Map<string, Set<string>>(INSIGHTS_VIEWS.map((view) => [view, new Set<string>()]));
  for (const [name, outputs] of ctes) qualifiers.set(name, outputs);
  const addQualifier = (name: string, outputs: Set<string>) => qualifiers.set(name, new Set([...(qualifiers.get(name) ?? []), ...outputs]));
  const fromItem = (start: number): SqlCheck | null => {
    let index = start;
    if (isWord(index, 'lateral')) index += 1;
    let end: number;
    let outputs = new Set<string>();
    if (isPunct(index, '(')) {
      end = closeOf.get(index)!;
      outputs = outputsOf(index, end);
    } else if (isWord(index, 'insights') && isPunct(index + 1, '.') && isWord(index + 2) && isView(tokens[index + 2]!.text)) {
      end = index + 2;
      views.add(tokens[end]!.text);
    } else if (isWord(index) && isView(tokens[index]!.text) && !isPunct(index + 1, '.')) {
      end = index;
      views.add(tokens[end]!.text);
    } else if (isWord(index) && ctes.has(tokens[index]!.text) && !isPunct(index + 1, '.')) {
      end = index;
      outputs = ctes.get(tokens[index]!.text)!;
    } else {
      const name = tokens[index]?.text ?? '';
      return refuse(isCatalog(name) ? 'system_catalog' : FORBIDDEN_WORDS.has(name) ? 'forbidden_word' : 'relation_not_allowed', name);
    }
    let alias = end + 1;
    if (isWord(alias, 'as')) alias += 1;
    if (isWord(alias) && !NOT_ALIAS.has(tokens[alias]!.text)) addQualifier(tokens[alias]!.text, outputs);
    return null;
  };
  {
    const inFrom = new Set<number>();
    let depth = 0;
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.kind === 'punct') {
        if (token.text === '(') depth += 1;
        if (token.text === ')') {
          inFrom.delete(depth);
          depth -= 1;
        }
        if (token.text === ',' && inFrom.has(depth)) {
          const refused = fromItem(index + 1);
          if (refused) return refused;
        }
        continue;
      }
      if (token.kind !== 'word') continue;
      if (FROM_LIST_END.has(token.text)) inFrom.delete(depth);
      if (token.text === 'from') {
        // Not a FROM clause: extract(month FROM x), trim(… FROM x), a IS [NOT] DISTINCT FROM b.
        if (FROM_IN_CALL.has(openerOf[index] ?? '') || isWord(index - 1, 'distinct')) continue;
        inFrom.add(depth);
        const refused = fromItem(index + 1);
        if (refused) return refused;
      }
      if (token.text === 'join') {
        const refused = fromItem(index + 1);
        if (refused) return refused;
      }
    }
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const after = tokens[index + 1];
    const before = tokens[index - 1];
    if (token.kind === 'punct') {
      // "." only after a name (or before the digits of a number like .5): never (row).function.
      if (token.text === '.' && before?.kind !== 'word' && !(after?.kind === 'number' && !(before?.kind === 'punct' && [')', ']'].includes(before.text)))) return refuse('column_not_allowed', '.');
      continue;
    }
    if (token.kind !== 'word') continue;
    const word = token.text;
    if (isCatalog(word)) return refuse('system_catalog', word);
    if (FORBIDDEN_WORDS.has(word)) return refuse('forbidden_word', word);
    // A type after "::" or in CAST(… AS type) must be a plain one.
    if (before?.kind === 'punct' && before.text === '::' && !ALLOWED_TYPES.has(word)) return refuse('forbidden_type', word);
    if (word === 'as' && openerOf[index] === 'cast' && !(after?.kind === 'word' && ALLOWED_TYPES.has(after.text))) return refuse('forbidden_type', after?.text ?? '');
    // name.name: insights.view, or a known qualifier with a column it has.
    if (after?.kind === 'punct' && after.text === '.' && !(before?.kind === 'punct' && before.text === '.')) {
      const name = tokens[index + 2];
      // A third part (db.schema.table) is never needed.
      if (tokens[index + 3]?.text === '.') return refuse('relation_not_allowed', word);
      // A view, CTE or alias first (leads, spend and campaigns are also schema names: as a
      // qualifier they need a column after them, and FROM never takes them with a ".").
      if (word === 'insights' || (SCHEMAS.has(word) && !qualifiers.has(word))) {
        if (word !== 'insights') return refuse('relation_not_allowed', word);
        if (!name || name.kind !== 'word' || !isView(name.text)) return refuse('relation_not_allowed', `insights.${name?.text ?? ''}`);
        views.add(name.text);
      } else {
        const outputs = qualifiers.get(word);
        if (!outputs) return refuse('relation_not_allowed', word);
        const star = name?.kind === 'punct' && name.text === '*';
        if (!star && !(name?.kind === 'word' && (VIEW_COLUMNS.has(name.text) || outputs.has(name.text)))) return refuse('column_not_allowed', `${word}.${name?.text ?? ''}`);
      }
    }
    // A call: the word right before "(" (not a column after ".").
    if (after?.kind === 'punct' && after.text === '(' && !(before?.kind === 'punct' && before.text === '.') && !KEYWORDS_BEFORE_PAREN.has(word) && !ALLOWED_FUNCTIONS.has(word)) {
      // A CTE's name is followed by AS (, not by (; a column list after a CTE name is refused too.
      return refuse('forbidden_function', word);
    }
    if (after?.kind === 'punct' && after.text === '(' && before?.kind === 'punct' && before.text === '.') return refuse('forbidden_function', word);
  }
  // Unqualified names resolve in the insights schema only (the runner sets search_path).
  for (const token of tokens) if (token.kind === 'word' && isView(token.text)) views.add(token.text);
  return { ok: true, sql, views: [...views] };
}
