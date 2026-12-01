/**
 * Supabase Storage-compatible `/storage/v1` backed by the local disk (.local-supabase/storage).
 * Object metadata lives in storage.objects and is read/written AS THE CALLER, so the app's
 * storage RLS policies apply. Signed URLs are HS256 JWTs, exactly like the hosted service.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STORAGE_DIR, signJwt, verifyJwt } from './config';
import type { Db } from './db';
import { HttpError, header, json, parseJsonBody, principalFrom, type Principal, type Req, type Res } from './http';
import { asPrincipal } from './tx';

const storageError = (status: number, error: string, message: string) => new HttpError(status, { statusCode: String(status), error, message });

type Bucket = { id: string; name: string; public: boolean; file_size_limit: number | null; allowed_mime_types: string[] | null; created_at: string; updated_at: string };

function splitKey(rest: string): { bucket: string; key: string } {
  const clean = rest.replace(/^\/+/, '');
  const i = clean.indexOf('/');
  const bucket = decodeURIComponent(i === -1 ? clean : clean.slice(0, i));
  const key = i === -1 ? '' : clean.slice(i + 1).split('/').map(decodeURIComponent).join('/');
  return { bucket, key };
}

function diskPath(bucket: string, key: string): string {
  const parts = key.split('/');
  if (!key || parts.some((p) => p === '' || p === '.' || p === '..') || /[<>:"|?*\\\0]/.test(key)) {
    throw storageError(400, 'InvalidKey', 'Invalid object key');
  }
  const full = path.resolve(STORAGE_DIR, bucket, ...parts);
  const root = path.resolve(STORAGE_DIR, bucket);
  if (!full.startsWith(root + path.sep)) throw storageError(400, 'InvalidKey', 'Invalid object key');
  return full;
}

/** One `bytes=` range (start-end, start-, or -suffix) clamped to the file; null when it cannot be satisfied. Multi-range is not supported (browsers do not ask for it). */
export function parseRange(value: string, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
}

function bytesOfUpload(req: Req): { data: Buffer; mime: string; cacheControl: string } {
  const ct = header(req, 'content-type') ?? 'application/octet-stream';
  const headerCache = header(req, 'cache-control');
  const mimeOf = (v: string) => v.split(';')[0].trim().toLowerCase();
  if (ct.toLowerCase().startsWith('multipart/form-data')) {
    // storage-js sends browser uploads as multipart: a `cacheControl` field and the file under an empty/`file` name.
    const boundary = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/)?.slice(1).find(Boolean);
    if (!boundary) throw storageError(400, 'InvalidRequest', 'Malformed multipart body');
    const raw = req.body;
    const delim = Buffer.from(`--${boundary}`);
    let cacheControl = headerCache ?? 'max-age=3600';
    let file: { data: Buffer; mime: string } | null = null;
    let pos = raw.indexOf(delim);
    while (pos !== -1) {
      const next = raw.indexOf(delim, pos + delim.length);
      if (next === -1) break;
      let part = raw.subarray(pos + delim.length, next);
      if (part.subarray(0, 2).toString() === '\r\n') part = part.subarray(2);
      if (part.subarray(part.length - 2).toString() === '\r\n') part = part.subarray(0, part.length - 2);
      const split = part.indexOf('\r\n\r\n');
      if (split !== -1) {
        const head = part.subarray(0, split).toString('utf8');
        const content = part.subarray(split + 4);
        const name = head.match(/name="([^"]*)"/i)?.[1] ?? '';
        const partMime = head.match(/content-type:\s*([^\r\n]+)/i)?.[1];
        if (/filename=/i.test(head) || (name !== 'cacheControl' && partMime)) file = { data: Buffer.from(content), mime: mimeOf(partMime ?? 'application/octet-stream') };
        else if (name === 'cacheControl') cacheControl = `max-age=${content.toString('utf8').trim()}`;
      }
      pos = next;
    }
    if (!file) throw storageError(400, 'InvalidRequest', 'No file found in the upload');
    return { ...file, cacheControl };
  }
  return { data: req.body, mime: mimeOf(ct), cacheControl: headerCache ?? 'max-age=3600' };
}

export function createStorageHandler(db: Db) {
  async function getBucket(id: string): Promise<Bucket> {
    const r = await db.query<Bucket>(`select id, name, public, file_size_limit::float8 as file_size_limit, allowed_mime_types, created_at::text, updated_at::text from storage.buckets where id = $1`, [id]);
    if (!r.rows[0]) throw storageError(404, 'Bucket not found', 'Bucket not found');
    return r.rows[0];
  }

  const rlsDenied = (e: unknown): never => {
    const code = (e as { code?: string }).code;
    if (code === '42501') throw storageError(403, 'Unauthorized', 'new row violates row-level security policy');
    throw e;
  };

  function signToken(bucket: string, key: string, expiresIn: number): string {
    return signJwt({ url: `${bucket}/${key}` }, expiresIn);
  }
  const signedPath = (bucket: string, key: string, expiresIn: number) => `/object/sign/${bucket}/${key}?token=${signToken(bucket, key, expiresIn)}`;

  async function serve(req: Req, bucket: string, key: string, meta: Record<string, unknown> | null, extra: Record<string, string> = {}): Promise<Res> {
    const file = diskPath(bucket, key);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      throw storageError(404, 'not_found', 'Object not found');
    }
    const etag = `"${createHash('md5').update(`${stat.size}-${stat.mtimeMs}`).digest('hex')}"`;
    const headers: Record<string, string> = {
      'content-type': String(meta?.mimetype ?? 'application/octet-stream'),
      'cache-control': String(meta?.cacheControl ?? 'max-age=3600'),
      etag,
      'last-modified': stat.mtime.toUTCString(),
      'accept-ranges': 'bytes',
      'cross-origin-resource-policy': 'cross-origin',
      ...extra,
    };
    if (header(req, 'if-none-match') === etag) return { status: 304, headers };

    // Byte ranges, like the hosted service: <video> asks for them, and iOS Safari will not play a clip without them.
    const range = header(req, 'range');
    if (range) {
      const r = parseRange(range, stat.size);
      if (!r) return { status: 416, headers: { ...headers, 'content-range': `bytes */${stat.size}` } };
      headers['content-range'] = `bytes ${r.start}-${r.end}/${stat.size}`;
      headers['content-length'] = String(r.end - r.start + 1);
      if (req.method === 'HEAD') return { status: 206, headers };
      const fd = fs.openSync(file, 'r');
      try {
        const buf = Buffer.alloc(r.end - r.start + 1);
        fs.readSync(fd, buf, 0, buf.length, r.start);
        return { status: 206, headers, body: buf };
      } finally {
        fs.closeSync(fd);
      }
    }
    headers['content-length'] = String(stat.size);
    return { status: 200, headers, body: req.method === 'HEAD' ? undefined : fs.readFileSync(file) };
  }

  async function metaFor(bucket: string, key: string): Promise<Record<string, unknown> | null> {
    const r = await db.query<{ metadata: Record<string, unknown> | null }>(`select metadata from storage.objects where bucket_id = $1 and name = $2`, [bucket, key]);
    return r.rows[0]?.metadata ?? null;
  }

  /** Is the object visible to this caller under the storage SELECT policies? */
  async function visibleKeys(who: Principal, bucket: string, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await asPrincipal(db, who, { readOnly: true }, (tx) =>
      tx.query<{ name: string }>(`select name from storage.objects where bucket_id = $1 and name = any($2::text[])`, [bucket, keys]),
    );
    return new Set(rows.rows.map((r) => r.name));
  }

  async function handle(req: Req, sub: string): Promise<Res> {
    const method = req.method;
    let m: RegExpMatchArray | null;

    // ---- signed download (no API key; the token is the credential) ----
    if ((m = sub.match(/^\/object\/sign\/([^/]+)\/(.+)$/)) && (method === 'GET' || method === 'HEAD')) {
      const { bucket, key } = splitKey(`${m[1]}/${m[2]}`);
      const token = req.url.searchParams.get('token') ?? '';
      const v = verifyJwt(token);
      if (!v.ok) throw storageError(400, 'InvalidJWT', v.reason === 'expired' ? 'exp claim timestamp check failed' : 'invalid signature');
      if (v.claims.url !== `${bucket}/${key}`) throw storageError(400, 'InvalidSignature', 'The token does not match this object');
      const dl = req.url.searchParams.get('download');
      return serve(req, bucket, key, await metaFor(bucket, key), dl !== null ? { 'content-disposition': `attachment; filename="${dl || path.basename(key)}"` } : {});
    }

    if (sub.startsWith('/object/public/')) throw storageError(400, 'Bucket not found', 'Bucket not found');

    const who = principalFrom(req, 'storage');

    // ---- authenticated download ----
    if ((m = sub.match(/^\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/)) && (method === 'GET' || method === 'HEAD') && !/^\/object\/(sign|list|info)\//.test(sub)) {
      const { bucket, key } = splitKey(`${m[1]}/${m[2]}`);
      await getBucket(bucket);
      if (!(await visibleKeys(who, bucket, [key])).has(key)) throw storageError(404, 'not_found', 'Object not found');
      return serve(req, bucket, key, await metaFor(bucket, key));
    }

    // ---- batch sign ----
    if ((m = sub.match(/^\/object\/sign\/([^/]+)$/)) && method === 'POST') {
      const bucket = decodeURIComponent(m[1]);
      await getBucket(bucket);
      const body = parseJsonBody<{ expiresIn?: number; paths?: string[] }>(req) ?? {};
      const paths = Array.isArray(body.paths) ? body.paths.map(String) : [];
      const expiresIn = Number(body.expiresIn) > 0 ? Number(body.expiresIn) : 3600;
      const visible = await visibleKeys(who, bucket, paths);
      return json(
        200,
        paths.map((p) =>
          visible.has(p)
            ? { error: null, path: p, signedURL: signedPath(bucket, p, expiresIn) }
            : { error: 'Either the object does not exist or you do not have access to it', path: p, signedURL: null },
        ),
      );
    }

    // ---- single sign ----
    if ((m = sub.match(/^\/object\/sign\/([^/]+)\/(.+)$/)) && method === 'POST') {
      const { bucket, key } = splitKey(`${m[1]}/${m[2]}`);
      await getBucket(bucket);
      const body = parseJsonBody<{ expiresIn?: number }>(req) ?? {};
      if (!(await visibleKeys(who, bucket, [key])).has(key)) throw storageError(400, 'not_found', 'Object not found');
      return json(200, { signedURL: signedPath(bucket, key, Number(body.expiresIn) > 0 ? Number(body.expiresIn) : 3600) });
    }

    // ---- remove (bulk) ----
    if ((m = sub.match(/^\/object\/([^/]+)$/)) && method === 'DELETE') {
      const bucket = decodeURIComponent(m[1]);
      await getBucket(bucket);
      const body = parseJsonBody<{ prefixes?: string[] }>(req) ?? {};
      const prefixes = Array.isArray(body.prefixes) ? body.prefixes.map(String) : [];
      return json(200, await removeKeys(who, bucket, prefixes));
    }
    // ---- remove (single) ----
    if ((m = sub.match(/^\/object\/([^/]+)\/(.+)$/)) && method === 'DELETE') {
      const { bucket, key } = splitKey(`${m[1]}/${m[2]}`);
      await getBucket(bucket);
      const removed = await removeKeys(who, bucket, [key]);
      if (removed.length === 0) throw storageError(404, 'not_found', 'Object not found');
      return json(200, { message: 'Successfully deleted' });
    }

    // ---- list ----
    if ((m = sub.match(/^\/object\/list\/([^/]+)$/)) && method === 'POST') {
      const bucket = decodeURIComponent(m[1]);
      await getBucket(bucket);
      const body = parseJsonBody<{ prefix?: string; limit?: number; offset?: number; search?: string; sortBy?: { column?: string; order?: string } }>(req) ?? {};
      const prefix = (body.prefix ?? '').replace(/^\/+|\/+$/g, '');
      const like = `${prefix ? `${prefix}/` : ''}`.replace(/[\\%_]/g, '\\$&') + '%';
      const rows = await asPrincipal(db, who, { readOnly: true }, (tx) =>
        tx.query<{ id: string; name: string; created_at: string; updated_at: string; last_accessed_at: string; metadata: unknown }>(
          `select id, name, created_at::text, updated_at::text, last_accessed_at::text, metadata from storage.objects where bucket_id = $1 and name like $2 order by name`,
          [bucket, like],
        ),
      );
      const seen = new Set<string>();
      let entries: { name: string; id: string | null; updated_at: string | null; created_at: string | null; last_accessed_at: string | null; metadata: unknown }[] = [];
      for (const r of rows.rows) {
        const rest = prefix ? r.name.slice(prefix.length + 1) : r.name;
        const slash = rest.indexOf('/');
        if (slash === -1) entries.push({ name: rest, id: r.id, updated_at: r.updated_at, created_at: r.created_at, last_accessed_at: r.last_accessed_at, metadata: r.metadata });
        else if (!seen.has(rest.slice(0, slash))) {
          seen.add(rest.slice(0, slash));
          entries.push({ name: rest.slice(0, slash), id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null });
        }
      }
      if (body.search) entries = entries.filter((e) => e.name.toLowerCase().includes(String(body.search).toLowerCase()));
      const col = body.sortBy?.column === 'created_at' || body.sortBy?.column === 'updated_at' ? body.sortBy.column : 'name';
      entries.sort((a, b) => String(a[col] ?? a.name).localeCompare(String(b[col] ?? b.name)) * (body.sortBy?.order === 'desc' ? -1 : 1));
      const offset = Math.max(0, Number(body.offset) || 0);
      return json(200, entries.slice(offset, offset + (Number(body.limit) > 0 ? Number(body.limit) : 100)));
    }

    // ---- move / copy ----
    if ((sub === '/object/move' || sub === '/object/copy') && method === 'POST') {
      const body = parseJsonBody<{ bucketId?: string; sourceKey?: string; destinationKey?: string; destinationBucket?: string }>(req) ?? {};
      const bucket = String(body.bucketId ?? '');
      const dstBucket = String(body.destinationBucket ?? bucket);
      const src = String(body.sourceKey ?? '');
      const dst = String(body.destinationKey ?? '');
      await getBucket(bucket);
      await getBucket(dstBucket);
      const from = diskPath(bucket, src);
      const to = diskPath(dstBucket, dst);
      const move = sub.endsWith('move');
      await asPrincipal(db, who, {}, async (tx) => {
        const cur = await tx.query<{ metadata: unknown }>(`select metadata from storage.objects where bucket_id = $1 and name = $2`, [bucket, src]);
        if (!cur.rows[0]) throw storageError(404, 'not_found', 'Object not found');
        if (move) await tx.query(`update storage.objects set bucket_id = $3, name = $4, updated_at = now() where bucket_id = $1 and name = $2`, [bucket, src, dstBucket, dst]);
        else await tx.query(`insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ($1, $2, $3::uuid, $4, $5::jsonb)`, [dstBucket, dst, who.sub, who.sub, JSON.stringify(cur.rows[0].metadata)]);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        if (move) fs.renameSync(from, to);
        else fs.copyFileSync(from, to);
      }).catch(rlsDenied);
      return json(200, move ? { message: 'Successfully moved' } : { Key: `${dstBucket}/${dst}` });
    }

    // ---- upload / update ----
    if ((m = sub.match(/^\/object\/([^/]+)\/(.+)$/)) && (method === 'POST' || method === 'PUT')) {
      const { bucket, key } = splitKey(`${m[1]}/${m[2]}`);
      const b = await getBucket(bucket);
      const file = diskPath(bucket, key);
      const up = bytesOfUpload(req);
      if (b.file_size_limit !== null && up.data.length > b.file_size_limit) throw storageError(413, 'Payload too large', 'The object exceeded the maximum allowed size');
      if (b.allowed_mime_types?.length && !b.allowed_mime_types.includes(up.mime)) throw storageError(415, 'invalid_mime_type', `mime type ${up.mime} is not supported`);
      const upsert = header(req, 'x-upsert') === 'true' || method === 'PUT';
      const meta = { size: up.data.length, mimetype: up.mime, cacheControl: up.cacheControl, eTag: `"${createHash('md5').update(up.data).digest('hex')}"`, lastModified: new Date().toISOString(), contentLength: up.data.length, httpStatusCode: 200 };
      const existing = await db.query<{ id: string }>(`select id from storage.objects where bucket_id = $1 and name = $2`, [bucket, key]);
      if (existing.rows.length && !upsert && method === 'POST') throw storageError(409, 'Duplicate', 'The resource already exists');

      const id = await asPrincipal(db, who, {}, async (tx) => {
        let objectId: string;
        if (existing.rows.length) {
          const r = await tx.query<{ id: string }>(`update storage.objects set metadata = $3::jsonb, updated_at = now(), last_accessed_at = now() where bucket_id = $1 and name = $2 returning id`, [bucket, key, JSON.stringify(meta)]);
          if (r.rows.length === 0) throw storageError(403, 'Unauthorized', 'new row violates row-level security policy');
          objectId = r.rows[0].id;
        } else {
          const r = await tx.query<{ id: string }>(
            `insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ($1, $2, $3::uuid, $4, $5::jsonb) returning id`,
            [bucket, key, who.sub, who.sub, JSON.stringify(meta)],
          );
          objectId = r.rows[0].id;
        }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, up.data);
        return objectId;
      }).catch(rlsDenied);
      return json(200, { Id: id, Key: `${bucket}/${key}`, id });
    }

    // ---- buckets ----
    if (sub === '/bucket' && method === 'GET') {
      const r = await db.query<Bucket>(`select id, name, public, file_size_limit::float8 as file_size_limit, allowed_mime_types, created_at::text, updated_at::text from storage.buckets order by name`);
      return json(200, r.rows);
    }
    if ((m = sub.match(/^\/bucket\/([^/]+)$/)) && method === 'GET') return json(200, await getBucket(decodeURIComponent(m[1])));
    if (sub === '/bucket' && method === 'POST') {
      if (who.role !== 'service_role') throw storageError(403, 'Unauthorized', 'new row violates row-level security policy');
      const body = parseJsonBody<{ id?: string; name?: string; public?: boolean; file_size_limit?: number; allowed_mime_types?: string[] }>(req) ?? {};
      const id = body.id ?? body.name;
      if (!id || !/^[\w.-]+$/.test(id)) throw storageError(400, 'InvalidBucketName', 'Bucket name invalid');
      await db.query(`insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ($1, $1, $2, $3, $4::text[]) on conflict (id) do nothing`, [id, body.public ?? false, body.file_size_limit ?? null, body.allowed_mime_types ?? null]);
      return json(200, { name: id });
    }

    throw storageError(404, 'not_found', `Not found: ${method} /storage/v1${sub}`);
  }

  async function removeKeys(who: Principal, bucket: string, keys: string[]) {
    if (keys.length === 0) return [];
    const rows = await asPrincipal(db, who, {}, (tx) =>
      tx.query<{ id: string; name: string; bucket_id: string; created_at: string; updated_at: string; metadata: unknown }>(
        `delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning id, name, bucket_id, created_at::text, updated_at::text, metadata`,
        [bucket, keys],
      ),
    );
    for (const r of rows.rows) {
      try {
        fs.rmSync(diskPath(bucket, r.name), { force: true });
      } catch {
        // metadata is gone; a leftover file is harmless
      }
    }
    return rows.rows.map((r) => ({ ...r, owner: null, last_accessed_at: r.updated_at, buckets: { id: bucket, name: bucket } }));
  }

  return { handle, newId: randomUUID };
}
