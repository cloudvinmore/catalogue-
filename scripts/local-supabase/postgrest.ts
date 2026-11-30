/**
 * A PostgREST-compatible `/rest/v1` implementation on top of PGlite.
 * Covers what supabase-js emits: column/JSON-path selects, embedded resources (to-one / to-many,
 * `!inner`, `!fk` hints, embedded filters), all filter operators incl. nested and/or/not,
 * order/limit/offset/count, insert/upsert/update/delete with `return=representation`,
 * `Accept: application/vnd.pgrst.object+json` (single/maybeSingle) and `/rpc/<fn>`.
 * Every request runs as the caller's Postgres role (see tx.ts), so RLS is the real thing.
 */
import type { Db } from './db';
import { HttpError, header, json, parseJsonBody, principalFrom, type Req, type Res } from './http';
import { asPrincipal, quoteIdent, type Tx } from './tx';

// ---------------------------------------------------------------------------
// Schema cache
// ---------------------------------------------------------------------------
type Relation = { kind: string; columns: Map<string, string>; pk: string[] };
type Fk = { name: string; src: string; tgt: string; srcCols: string[]; tgtCols: string[] };
type Fn = { name: string; argNames: string[]; argTypes: string[]; retSet: boolean; retTypeKind: string; retType: string };
type Schema = { relations: Map<string, Relation>; fks: Fk[]; fns: Fn[] };

function toArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') return v.replace(/^\{|\}$/g, '').split(',').filter(Boolean);
  return [];
}

async function loadSchema(db: Db): Promise<Schema> {
  const rel = await db.query<{ rel: string; kind: string; col: string; type: string }>(
    `select c.relname::text as rel, c.relkind::text as kind, a.attname::text as col, format_type(a.atttypid, a.atttypmod) as type
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r','v','m','p','f')
      order by c.relname, a.attnum`,
  );
  const relations = new Map<string, Relation>();
  for (const r of rel.rows) {
    let entry = relations.get(r.rel);
    if (!entry) relations.set(r.rel, (entry = { kind: r.kind, columns: new Map(), pk: [] }));
    entry.columns.set(r.col, r.type);
  }
  const pk = await db.query<{ rel: string; col: string }>(
    `select c.relname::text as rel, a.attname::text as col
       from pg_index i
       join pg_class c on c.oid = i.indrelid
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum = any (i.indkey)
      where i.indisprimary and n.nspname = 'public'
      order by array_position(i.indkey::int2[], a.attnum)`,
  );
  for (const r of pk.rows) relations.get(r.rel)?.pk.push(r.col);

  const fkRows = await db.query<{ name: string; src: string; tgt: string; src_cols: unknown; tgt_cols: unknown }>(
    `select con.conname::text as name, sc.relname::text as src, tc.relname::text as tgt,
            array(select a.attname::text from unnest(con.conkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum order by k.ord) as src_cols,
            array(select a.attname::text from unnest(con.confkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum order by k.ord) as tgt_cols
       from pg_constraint con
       join pg_class sc on sc.oid = con.conrelid
       join pg_class tc on tc.oid = con.confrelid
       join pg_namespace n on n.oid = sc.relnamespace
      where con.contype = 'f' and n.nspname = 'public'`,
  );
  const fks = fkRows.rows.map((r) => ({ name: r.name, src: r.src, tgt: r.tgt, srcCols: toArray(r.src_cols), tgtCols: toArray(r.tgt_cols) }));

  const fnRows = await db.query<{ name: string; argnames: unknown; argtypes: unknown; retset: boolean; kind: string; rettype: string }>(
    `select p.proname::text as name,
            coalesce(p.proargnames, '{}')::text[] as argnames,
            coalesce((select array_agg(format_type(t.oid, null) order by u.ord)
                        from unnest(p.proargtypes::oid[]) with ordinality u(oid, ord)
                        join pg_type t on t.oid = u.oid), '{}')::text[] as argtypes,
            p.proretset as retset, t.typtype::text as kind, format_type(p.prorettype, null) as rettype
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public' and p.prokind = 'f'`,
  );
  const fns = fnRows.rows.map((r) => ({
    name: r.name,
    argNames: toArray(r.argnames),
    argTypes: toArray(r.argtypes),
    retSet: r.retset,
    retTypeKind: r.kind,
    retType: r.rettype,
  }));
  return { relations, fks, fns };
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------
function splitTop(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      cur += ch;
      if (ch === '\\' && i + 1 < s.length) cur += s[++i];
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur !== '') out.push(cur);
  return out;
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\(.)/g, '$1');
  return t;
}

function pgrst(status: number, code: string, message: string, details: string | null = null, hint: string | null = null): HttpError {
  return new HttpError(status, { code, details, hint, message });
}

type ColSpec = { base: string; path: { op: '->' | '->>'; key: string }[] };

function parseColSpec(spec: string): ColSpec {
  const m = spec.match(/^([A-Za-z_][\w$]*)((?:->>?(?:[\w$-]+))*)$/);
  if (!m) throw pgrst(400, 'PGRST100', `"failed to parse column '${spec}'"`);
  const path: ColSpec['path'] = [];
  for (const seg of m[2].matchAll(/(->>?)([\w$-]+)/g)) path.push({ op: seg[1] as '->' | '->>', key: seg[2] });
  return { base: m[1], path };
}

class Ctx {
  params: unknown[] = [];
  n = 0;
  constructor(public schema: Schema) {}
  add(v: unknown, cast?: string): string {
    this.params.push(v);
    return `$${this.params.length}${cast ? `::${cast}` : ''}`;
  }
  alias(prefix: string): string {
    return `${prefix}${++this.n}`;
  }
}

type ColRef = { sql: string; type?: string };

function colRef(ctx: Ctx, alias: string, table: string | null, spec: string): ColRef {
  const c = parseColSpec(spec);
  const rel = table ? ctx.schema.relations.get(table) : undefined;
  const type = rel?.columns.get(c.base);
  if (rel && !type) throw pgrst(400, '42703', `column ${table}.${c.base} does not exist`);
  let sql = `${alias}.${quoteIdent(c.base)}`;
  for (const seg of c.path) {
    const k = /^-?\d+$/.test(seg.key) ? seg.key : `'${seg.key.replace(/'/g, "''")}'`;
    sql += `${seg.op}${k}`;
  }
  if (c.path.length === 0) return { sql, type };
  const last = c.path[c.path.length - 1];
  return { sql: `(${sql})`, type: last.op === '->>' ? 'text' : 'jsonb' };
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------
const CMP: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
const RANGE_OPS: Record<string, string> = { sl: '<<', sr: '>>', nxr: '&<', nxl: '&>', adj: '-|-' };
const FTS: Record<string, string> = { fts: 'to_tsquery', plfts: 'plainto_tsquery', phfts: 'phraseto_tsquery', wfts: 'websearch_to_tsquery' };

function condition(ctx: Ctx, alias: string, table: string | null, colSpec: string, expr: string): string {
  let rest = expr;
  let negate = false;
  if (rest.startsWith('not.')) {
    negate = true;
    rest = rest.slice(4);
  }
  const dot = rest.indexOf('.');
  const opRaw = dot === -1 ? rest : rest.slice(0, dot);
  const val = dot === -1 ? '' : rest.slice(dot + 1);
  const fts = opRaw.match(/^(fts|plfts|phfts|wfts)(?:\(([\w]+)\))?$/);
  const op = fts ? fts[1] : opRaw;
  const col = colRef(ctx, alias, table, colSpec);
  const T = col.type;
  const typed = (v: string) => ctx.add(v, T);
  let sql: string;

  if (op in CMP) sql = `${col.sql} ${CMP[op]} ${typed(val)}`;
  else if (op === 'like' || op === 'ilike') sql = `${col.sql}::text ${op} ${ctx.add(val.replace(/\*/g, '%'), 'text')}`;
  else if (op === 'match') sql = `${col.sql}::text ~ ${ctx.add(val, 'text')}`;
  else if (op === 'imatch') sql = `${col.sql}::text ~* ${ctx.add(val, 'text')}`;
  else if (op === 'in') {
    const inner = val.trim().replace(/^\(/, '').replace(/\)$/, '');
    const items = inner === '' ? [] : splitTop(inner).map(unquote);
    sql = items.length === 0 ? 'false' : `${col.sql} in (${items.map(typed).join(', ')})`;
  } else if (op === 'is') {
    const v = val.toLowerCase();
    if (!['null', 'true', 'false', 'unknown'].includes(v)) throw pgrst(400, 'PGRST100', `"unsupported value for is: '${val}'"`);
    sql = `${col.sql} is ${v}`;
  } else if (op === 'isdistinct') sql = `${col.sql} is distinct from ${typed(val)}`;
  else if (op === 'cs') sql = `${col.sql} @> ${ctx.add(val, T ?? 'jsonb')}`;
  else if (op === 'cd') sql = `${col.sql} <@ ${ctx.add(val, T ?? 'jsonb')}`;
  else if (op === 'ov') sql = `${col.sql} && ${ctx.add(val, T ?? 'jsonb')}`;
  else if (op in RANGE_OPS) sql = `${col.sql} ${RANGE_OPS[op]} ${typed(val)}`;
  else if (fts) {
    const cfg = fts[2] ? `${ctx.add(fts[2], 'regconfig')}, ` : '';
    const vec = T === 'tsvector' ? col.sql : `to_tsvector(${col.sql}::text)`;
    sql = `${vec} @@ ${FTS[op]}(${cfg}${ctx.add(val, 'text')})`;
  } else throw pgrst(400, 'PGRST100', `"unknown operator '${opRaw}' for column '${colSpec}'"`);

  return negate ? `not (${sql})` : sql;
}

function logicTree(ctx: Ctx, alias: string, table: string | null, kind: 'and' | 'or', inner: string, negate: boolean): string {
  const parts = splitTop(inner).map((item) => {
    const m = item.match(/^(not\.)?(and|or)\(([\s\S]*)\)$/);
    if (m) return logicTree(ctx, alias, table, m[2] as 'and' | 'or', m[3], Boolean(m[1]));
    const i = item.indexOf('.');
    if (i === -1) throw pgrst(400, 'PGRST100', `"failed to parse logic tree item '${item}'"`);
    return condition(ctx, alias, table, item.slice(0, i), item.slice(i + 1));
  });
  const joined = parts.length === 0 ? 'true' : `(${parts.join(kind === 'and' ? ' and ' : ' or ')})`;
  return negate ? `not ${joined}` : joined;
}

type Param = [string, string];
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'apikey']);

/** Filters that belong to this level (keys without a relation prefix). */
function levelFilters(ctx: Ctx, alias: string, table: string | null, params: Param[]): string[] {
  const out: string[] = [];
  for (const [k, v] of params) {
    if (RESERVED.has(k) || k.includes('.')) {
      // `or`/`and` are plain keys; `not.or` contains a dot and is handled below
      if (k !== 'not.or' && k !== 'not.and') continue;
    }
    if (k === 'or' || k === 'and' || k === 'not.or' || k === 'not.and') {
      const negate = k.startsWith('not.');
      const kind = (negate ? k.slice(4) : k) as 'and' | 'or';
      out.push(logicTree(ctx, alias, table, kind, v.replace(/^\(/, '').replace(/\)$/, ''), negate));
      continue;
    }
    out.push(condition(ctx, alias, table, k, v));
  }
  return out;
}

function levelOrder(ctx: Ctx, alias: string, table: string | null, params: Param[]): string {
  const o = params.find(([k]) => k === 'order')?.[1];
  if (!o) return '';
  const parts = splitTop(o).map((term) => {
    const [spec, ...mods] = term.split('.');
    let s = colRef(ctx, alias, table, spec).sql;
    for (const m of mods) {
      if (m === 'asc' || m === 'desc') s += ` ${m}`;
      else if (m === 'nullsfirst') s += ' nulls first';
      else if (m === 'nullslast') s += ' nulls last';
      else throw pgrst(400, 'PGRST100', `"unknown order modifier '${m}'"`);
    }
    return s;
  });
  return parts.length ? `order by ${parts.join(', ')}` : '';
}

function levelLimit(params: Param[]): string {
  const num = (name: string) => {
    const raw = params.find(([k]) => k === name)?.[1];
    if (raw === undefined) return null;
    if (!/^\d+$/.test(raw)) throw pgrst(400, 'PGRST100', `"${name} must be a non-negative integer"`);
    return Number(raw);
  };
  const limit = num('limit');
  const offset = num('offset');
  return `${limit !== null ? `limit ${limit}` : ''} ${offset !== null ? `offset ${offset}` : ''}`.trim();
}

function subParams(params: Param[], names: string[]): Param[] {
  const out: Param[] = [];
  for (const [k, v] of params) {
    for (const n of names) {
      if (k.startsWith(`${n}.`)) {
        out.push([k.slice(n.length + 1), v]);
        break;
      }
      if (k.startsWith(`not.${n}.`)) {
        out.push([`not.${k.slice(n.length + 5)}`, v]);
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// select= parsing and SQL generation (incl. embedded resources)
// ---------------------------------------------------------------------------
type SelItem =
  | { t: 'star' }
  | { t: 'col'; spec: string; alias?: string; cast?: string }
  | { t: 'rel'; name: string; alias?: string; hints: string[]; inner: boolean; items: SelItem[] };

function parseSelect(sel: string): SelItem[] {
  const items: SelItem[] = [];
  for (const raw of splitTop(sel)) {
    const piece = raw.trim();
    if (!piece) continue;
    if (piece === '*') {
      items.push({ t: 'star' });
      continue;
    }
    const rel = piece.match(/^(?:([\w$]+):)?([\w$]+)((?:![\w$]+)*)\(([\s\S]*)\)$/);
    if (rel) {
      const hints = rel[3] ? rel[3].split('!').filter(Boolean) : [];
      if (rel[2] === 'count' || rel[4].trim() === 'count()') throw pgrst(400, 'PGRST100', '"aggregate functions are not supported by the local server"');
      items.push({ t: 'rel', name: rel[2], alias: rel[1], hints: hints.filter((h) => h !== 'inner' && h !== 'left'), inner: hints.includes('inner'), items: parseSelect(rel[4]) });
      continue;
    }
    const col = piece.match(/^(?:([\w$]+):)?([^:]+?)(?:::([\w\s().,\[\]]+))?$/);
    if (!col) throw pgrst(400, 'PGRST100', `"failed to parse select item '${piece}'"`);
    items.push({ t: 'col', spec: col[2].trim(), alias: col[1], cast: col[3]?.trim() });
  }
  return items;
}

type Join = { kind: 'm2o' | 'o2m'; srcCols: string[]; tgtCols: string[] };

function resolveRel(schema: Schema, parent: string, target: string, hints: string[]): Join {
  // srcCols = columns on the parent side, tgtCols = columns on the embedded side
  let list: { c: Join; fk: Fk }[] = [];
  for (const fk of schema.fks) {
    if (fk.src === parent && fk.tgt === target) list.push({ c: { kind: 'm2o', srcCols: fk.srcCols, tgtCols: fk.tgtCols }, fk });
    if (fk.src === target && fk.tgt === parent) list.push({ c: { kind: 'o2m', srcCols: fk.tgtCols, tgtCols: fk.srcCols }, fk });
  }
  for (const h of hints) {
    const narrowed = list.filter(({ fk }) => fk.name === h || fk.srcCols.includes(h) || fk.tgtCols.includes(h));
    if (narrowed.length) list = narrowed;
  }
  if (list.length === 0) {
    throw pgrst(400, 'PGRST200', `Could not find a relationship between '${parent}' and '${target}' in the schema cache`, 'Searched for a foreign key relationship between these tables.');
  }
  if (list.length > 1) {
    throw pgrst(300, 'PGRST201', `Could not embed because more than one relationship was found for '${parent}' and '${target}'`, null, 'Disambiguate with a hint such as target!column(...).');
  }
  return list[0].c;
}

function joinCond(j: Join, parentAlias: string, childAlias: string): string {
  // srcCols are the parent's columns, tgtCols the embedded table's (normalised in resolveRel)
  return j.srcCols.map((c, i) => `${childAlias}.${quoteIdent(j.tgtCols[i])} = ${parentAlias}.${quoteIdent(c)}`).join(' and ');
}

type Level = { table: string; alias: string };

/** Builds the projection for one level. `extraWhere` receives the `!inner` existence conditions. */
function projection(ctx: Ctx, level: Level, items: SelItem[], params: Param[], extraWhere: string[]): string {
  const cols: string[] = [];
  const list = items.length ? items : [{ t: 'star' } as SelItem];
  for (const item of list) {
    if (item.t === 'star') {
      cols.push(`${level.alias}.*`);
    } else if (item.t === 'col') {
      const ref = colRef(ctx, level.alias, level.table, item.spec);
      const parsed = parseColSpec(item.spec);
      const name = item.alias ?? (parsed.path.length ? parsed.path[parsed.path.length - 1].key : parsed.base);
      cols.push(`${item.cast ? `(${ref.sql})::${item.cast}` : ref.sql} as ${quoteIdent(name)}`);
    } else {
      const outName = item.alias ?? item.name;
      const rp = subParams(params, item.alias ? [item.alias, item.name] : [item.name]);
      const j = resolveRel(ctx.schema, level.table, item.name, item.hints);
      if (!ctx.schema.relations.has(item.name)) throw pgrst(400, 'PGRST200', `Could not find a relationship between '${level.table}' and '${item.name}' in the schema cache`);

      const build = (alias: string, nestedWhere: string[]) => {
        const inner = projection(ctx, { table: item.name, alias }, item.items, rp, nestedWhere);
        const conds = [joinCond(j, level.alias, alias), ...levelFilters(ctx, alias, item.name, rp), ...nestedWhere];
        return { inner, where: conds.join(' and ') };
      };

      const a = ctx.alias('_e');
      const s = ctx.alias('_s');
      const nested: string[] = [];
      const { inner, where } = build(a, nested);
      const order = levelOrder(ctx, a, item.name, rp);
      const limit = levelLimit(rp);
      if (j.kind === 'o2m') {
        cols.push(`(select coalesce(json_agg(row_to_json(${s})), '[]'::json) from (select ${inner} from public.${quoteIdent(item.name)} as ${a} where ${where} ${order} ${limit}) ${s}) as ${quoteIdent(outName)}`);
      } else {
        cols.push(`(select row_to_json(${s}) from (select ${inner} from public.${quoteIdent(item.name)} as ${a} where ${where} limit 1) ${s}) as ${quoteIdent(outName)}`);
      }
      if (item.inner) {
        const a2 = ctx.alias('_x');
        const nested2: string[] = [];
        const inner2 = build(a2, nested2);
        extraWhere.push(`exists (select 1 from public.${quoteIdent(item.name)} as ${a2} where ${inner2.where})`);
      }
    }
  }
  return cols.join(', ');
}

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------
type Prefer = { return?: string; count?: string; resolution?: string; missing?: string };

function parsePrefer(req: Req): Prefer {
  const out: Record<string, string> = {};
  for (const part of (header(req, 'prefer') ?? '').split(',')) {
    const [k, v] = part.trim().split('=');
    if (k && v) out[k.trim()] = v.trim();
  }
  return out;
}

function mapPgError(e: unknown, role: string): HttpError {
  if (e instanceof HttpError) return e;
  const err = e as { code?: string; message?: string; detail?: string; hint?: string };
  const code = err.code ?? '';
  let status = 400;
  if (code === '42501') status = role === 'anon' ? 401 : 403;
  else if (code === '23505' || code === '23503' || code === '23P01') status = 409;
  else if (code === '42P01' || code === '42883') status = 404;
  else if (code === '25006') status = 405;
  else if (!code) status = 500;
  return new HttpError(status, { code: code || 'PGRST000', details: err.detail ?? null, hint: err.hint ?? null, message: err.message ?? 'Unknown error' });
}

function contentRange(start: number, rows: number, total: number | null): string {
  const range = rows === 0 ? '*' : `${start}-${start + rows - 1}`;
  return `${range}/${total ?? '*'}`;
}

function singleError(n: number): HttpError {
  return pgrst(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned', `The result contains ${n} rows`);
}

export function createRestHandler(db: Db) {
  let schemaPromise: Promise<Schema> | null = null;
  const getSchema = () => (schemaPromise ??= loadSchema(db));

  async function handle(req: Req, sub: string): Promise<Res> {
    const who = principalFrom(req, 'rest');
    const profile = header(req, req.method === 'GET' || req.method === 'HEAD' ? 'accept-profile' : 'content-profile');
    if (profile && profile !== 'public') throw pgrst(406, 'PGRST106', `The schema must be one of the following: public`);
    const schema = await getSchema();

    const name = decodeURIComponent(sub.replace(/^\/+/, '').split('/')[0] ?? '');
    if (!name) return json(200, { swagger: '2.0', info: { title: 'local supabase' } });
    const params: Param[] = [...req.url.searchParams.entries()];
    const prefer = parsePrefer(req);
    const accept = header(req, 'accept') ?? '';
    const wantsObject = accept.includes('application/vnd.pgrst.object+json');

    try {
      if (sub.startsWith('/rpc/')) return await rpc(req, who, schema, decodeURIComponent(sub.slice(5)), params, prefer, wantsObject);

      const rel = schema.relations.get(name);
      if (!rel) throw pgrst(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);
      const table = name;
      const q = quoteIdent(table);
      const selectParam = params.find(([k]) => k === 'select')?.[1];
      const items = selectParam ? parseSelect(selectParam) : [];

      if (req.method === 'GET' || req.method === 'HEAD') {
        return await asPrincipal(db, who, { readOnly: true }, async (tx) => {
          const ctx = new Ctx(schema);
          const extra: string[] = [];
          const list = projection(ctx, { table, alias: '_t' }, items, params, extra);
          const where = [...levelFilters(ctx, '_t', table, params), ...extra];
          const from = `public.${q} as _t`;
          const whereSql = where.length ? `where ${where.join(' and ')}` : '';
          const sql = `select coalesce(json_agg(row_to_json(_r)), '[]'::json)::text as body, count(*)::int as n
                         from (select ${list} from ${from} ${whereSql} ${levelOrder(ctx, '_t', table, params)} ${levelLimit(params)}) _r`;
          const out = await tx.query<{ body: string; n: number }>(sql, ctx.params);
          let total: number | null = null;
          if (prefer.count) {
            const cctx = new Ctx(schema);
            const cw = [...levelFilters(cctx, '_t', table, params)];
            // `!inner` filters also constrain the count
            const cextra: string[] = [];
            projection(cctx, { table, alias: '_t' }, items, params, cextra);
            cw.push(...cextra);
            const c = await tx.query<{ n: number }>(`select count(*)::int as n from ${from} ${cw.length ? `where ${cw.join(' and ')}` : ''}`, cctx.params);
            total = c.rows[0].n;
          }
          const start = Number(params.find(([k]) => k === 'offset')?.[1] ?? 0);
          return respondRows(req, out.rows[0].body, out.rows[0].n, start, total, wantsObject, 200);
        });
      }

      if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE') {
        const body = parseJsonBody(req);
        return await asPrincipal(db, who, {}, async (tx) => {
          const ctx = new Ctx(schema);
          let mutation: string;
          let returning = '_t.*';
          let status = 200;
          if (req.method === 'POST' || req.method === 'PUT') {
            mutation = buildInsert(ctx, table, rel, body, params, prefer, req.method === 'PUT');
            returning = '*';
            status = 201;
          } else if (req.method === 'PATCH') {
            mutation = buildUpdate(ctx, table, rel, body, params);
          } else {
            const where = levelFilters(ctx, '_t', table, params);
            mutation = `delete from public.${q} as _t ${where.length ? `where ${where.join(' and ')}` : ''}`;
          }

          const wantsRows = prefer.return === 'representation' || wantsObject;
          if (!wantsRows) {
            const r = await tx.query(mutation, ctx.params);
            return { status: status === 201 ? 201 : 204, headers: { 'content-range': `*/${prefer.count ? (r.affectedRows ?? 0) : '*'}` } };
          }
          const extra: string[] = [];
          const list = projection(ctx, { table, alias: '_t' }, items, params, extra);
          const sql = `with _m as (${mutation} returning ${returning})
                       select coalesce(json_agg(row_to_json(_r)), '[]'::json)::text as body, count(*)::int as n
                         from (select ${list} from _m as _t ${extra.length ? `where ${extra.join(' and ')}` : ''}) _r`;
          const out = await tx.query<{ body: string; n: number }>(sql, ctx.params);
          return respondRows(req, out.rows[0].body, out.rows[0].n, 0, out.rows[0].n, wantsObject, status);
        });
      }
      throw pgrst(405, 'PGRST101', `Unsupported HTTP method: ${req.method}`);
    } catch (e) {
      throw mapPgError(e, who.role);
    }
  }

  function respondRows(req: Req, body: string, n: number, start: number, total: number | null, single: boolean, status: number): Res {
    const headers: Record<string, string> = { 'content-type': 'application/json; charset=utf-8', 'content-range': contentRange(start, n, total) };
    if (single) {
      if (n !== 1) throw singleError(n);
      const arr = JSON.parse(body) as unknown[];
      headers['content-type'] = 'application/vnd.pgrst.object+json; charset=utf-8';
      return { status, headers, body: JSON.stringify(arr[0]) };
    }
    return { status, headers, body: req.method === 'HEAD' ? undefined : body };
  }

  function buildInsert(ctx: Ctx, table: string, rel: Relation, body: unknown, params: Param[], prefer: Prefer, upsertPut: boolean): string {
    const rows = Array.isArray(body) ? body : [body];
    if (rows.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) throw pgrst(400, 'PGRST102', 'All object keys must match');
    const requested = params.find(([k]) => k === 'columns')?.[1];
    const cols = requested ? splitTop(requested).map(unquote) : [...new Set(rows.flatMap((r) => Object.keys(r as object)))];
    for (const c of cols) {
      if (!rel.columns.has(c)) throw pgrst(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`);
    }
    const q = quoteIdent(table);
    const colList = cols.map(quoteIdent).join(', ');
    const payload = ctx.add(JSON.stringify(rows), 'json');
    let sql = cols.length
      ? `insert into public.${q} (${colList}) select ${colList} from json_populate_recordset(null::public.${q}, ${payload})`
      : `insert into public.${q} select * from json_populate_recordset(null::public.${q}, ${payload}) where false`;
    const resolution = prefer.resolution ?? (upsertPut ? 'merge-duplicates' : undefined);
    if (resolution === 'merge-duplicates' || resolution === 'ignore-duplicates') {
      const onConflict = params.find(([k]) => k === 'on_conflict')?.[1];
      const target = (onConflict ? splitTop(onConflict).map(unquote) : rel.pk).map(quoteIdent);
      if (resolution === 'ignore-duplicates') {
        sql += ` on conflict ${target.length ? `(${target.join(', ')})` : ''} do nothing`;
      } else {
        if (target.length === 0) throw pgrst(400, 'PGRST102', 'Upsert needs a primary key or on_conflict');
        const sets = cols.map(quoteIdent).filter((c) => !target.includes(c)).map((c) => `${c} = excluded.${c}`);
        sql += sets.length ? ` on conflict (${target.join(', ')}) do update set ${sets.join(', ')}` : ` on conflict (${target.join(', ')}) do nothing`;
      }
    }
    return sql;
  }

  function buildUpdate(ctx: Ctx, table: string, rel: Relation, body: unknown, params: Param[]): string {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw pgrst(400, 'PGRST102', 'Body must be a JSON object');
    const cols = Object.keys(body as object);
    for (const c of cols) if (!rel.columns.has(c)) throw pgrst(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`);
    const q = quoteIdent(table);
    if (cols.length === 0) {
      const first = quoteIdent([...rel.columns.keys()][0]);
      return `update public.${q} as _t set ${first} = _t.${first} where false`;
    }
    const payload = ctx.add(JSON.stringify(body), 'json');
    const where = levelFilters(ctx, '_t', table, params);
    return `update public.${q} as _t set ${cols.map((c) => `${quoteIdent(c)} = _r.${quoteIdent(c)}`).join(', ')}
              from json_populate_record(null::public.${q}, ${payload}) as _r
             ${where.length ? `where ${where.join(' and ')}` : ''}`;
  }

  async function rpc(req: Req, who: ReturnType<typeof principalFrom>, schema: Schema, fnName: string, params: Param[], prefer: Prefer, wantsObject: boolean): Promise<Res> {
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    if (!isGet && req.method !== 'POST') throw pgrst(405, 'PGRST101', `Unsupported HTTP method: ${req.method}`);
    let args: Record<string, unknown> = {};
    if (isGet) {
      for (const [k, v] of params) if (!RESERVED.has(k) && !k.includes('.') && schema.fns.some((f) => f.name === fnName && f.argNames.includes(k))) args[k] = v;
    } else {
      const body = parseJsonBody(req);
      if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body))) throw pgrst(400, 'PGRST102', 'RPC body must be a JSON object');
      args = (body ?? {}) as Record<string, unknown>;
    }
    const candidates = schema.fns.filter((f) => f.name === fnName);
    if (candidates.length === 0) throw pgrst(404, 'PGRST202', `Could not find the function public.${fnName} in the schema cache`);
    const keys = Object.keys(args);
    const fn = candidates.find((f) => keys.every((k) => f.argNames.includes(k)));
    if (!fn) throw pgrst(404, 'PGRST202', `Could not find the function public.${fnName}(${keys.join(', ')}) in the schema cache`);

    return asPrincipal(db, who, { readOnly: isGet }, async (tx: Tx) => {
      const ctx = new Ctx(schema);
      const used = fn.argNames.map((n, i) => ({ n, t: fn.argTypes[i] })).filter((a) => keys.includes(a.n));
      // Bind the arguments only when the call uses them: a zero-argument function (e.g. my_permissions()) must get no bind parameter.
      const argsJson = used.length ? ctx.add(JSON.stringify(args), 'json') : '';
      const record = used.length ? `json_to_record(${argsJson}) as _a(${used.map((a) => `${quoteIdent(a.n)} ${a.t}`).join(', ')}), lateral ` : '';
      const call = `${record}public.${quoteIdent(fn.name)}(${used.map((a) => `${quoteIdent(a.n)} => _a.${quoteIdent(a.n)}`).join(', ')}) as _fn`;

      if (fn.retType === 'void') {
        await tx.query(`select 1 from ${call}`, ctx.params);
        return { status: 204 };
      }
      const rowMode = fn.retTypeKind === 'c' || fn.retType === 'record';
      if (!rowMode) {
        const sql = fn.retSet
          ? `select coalesce(json_agg(to_json(_fn)), '[]'::json)::text as body from ${call}`
          : `select to_json(_fn)::text as body from ${call}`;
        const out = await tx.query<{ body: string | null }>(sql, ctx.params);
        const body = out.rows[0]?.body ?? 'null';
        return { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: req.method === 'HEAD' ? undefined : body };
      }
      const selectParam = params.find(([k]) => k === 'select')?.[1];
      const items = selectParam ? parseSelect(selectParam) : [];
      const extra: string[] = [];
      const from = `(select _fn.* from ${call}) as _t`;
      // composite-returning functions are relations without a pg_class entry: columns are unchecked
      const list = projection(ctx, { table: fn.name, alias: '_t' }, items, params, extra);
      const where = [...levelFilters(ctx, '_t', null, params), ...extra];
      const sql = `select coalesce(json_agg(row_to_json(_r)), '[]'::json)::text as body, count(*)::int as n
                     from (select ${list} from ${from} ${where.length ? `where ${where.join(' and ')}` : ''} ${levelOrder(ctx, '_t', null, params)} ${levelLimit(params)}) _r`;
      const out = await tx.query<{ body: string; n: number }>(sql, ctx.params);
      return respondRows(req, out.rows[0].body, out.rows[0].n, 0, prefer.count ? out.rows[0].n : null, wantsObject, 200);
    });
  }

  return { handle, invalidate: () => (schemaPromise = null) };
}
