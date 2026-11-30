/**
 * GoTrue-compatible `/auth/v1`: password sign-in, refresh, getUser, sign-out, update self,
 * recover (logged to the console), and the admin user API used with the service-role key.
 * Passwords are bcrypt hashes (pgcrypto) in auth.users, the same shape as the hosted service.
 */
import { randomUUID } from 'node:crypto';
import { ACCESS_TOKEN_TTL_S, API_URL, REFRESH_TOKEN_TTL_S, signJwt, verifyJwt } from './config';
import type { Db } from './db';
import { HttpError, json, parseJsonBody, principalFrom, type Req, type Res } from './http';

type UserRow = {
  id: string;
  aud: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  email_confirmed_at: string | null;
  banned_until: string | null;
  raw_app_meta_data: Record<string, unknown>;
  raw_user_meta_data: Record<string, unknown>;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
};

const USER_COLS = `id, aud, role, email, phone, email_confirmed_at::text, banned_until::text, raw_app_meta_data, raw_user_meta_data,
  last_sign_in_at::text, created_at::text, updated_at::text`;

const authError = (status: number, error_code: string, msg: string) => new HttpError(status, { code: status, error_code, msg });

function toUser(u: UserRow) {
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
  return {
    id: u.id,
    aud: u.aud ?? 'authenticated',
    role: u.role ?? 'authenticated',
    email: u.email ?? '',
    email_confirmed_at: iso(u.email_confirmed_at),
    phone: u.phone ?? '',
    confirmed_at: iso(u.email_confirmed_at),
    last_sign_in_at: iso(u.last_sign_in_at),
    app_metadata: u.raw_app_meta_data ?? {},
    user_metadata: u.raw_user_meta_data ?? {},
    identities: [],
    created_at: iso(u.created_at),
    updated_at: iso(u.updated_at),
    is_anonymous: false,
    ...(u.banned_until ? { banned_until: iso(u.banned_until) } : {}),
  };
}

/** Go-style durations as used by GoTrue's `ban_duration`: "none", "24h", "876000h", "30m", "1h30m". */
function banUntil(duration: string): string | null {
  if (duration === 'none') return null;
  let ms = 0;
  const re = /(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g;
  let matched = 0;
  for (const m of duration.matchAll(re)) {
    matched += m[0].length;
    const n = Number(m[1]);
    ms += n * ({ ns: 1e-6, us: 1e-3, 'µs': 1e-3, ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as Record<string, number>)[m[2]];
  }
  if (matched !== duration.length || ms <= 0) throw authError(400, 'validation_failed', `invalid duration '${duration}'`);
  return new Date(Date.now() + ms).toISOString();
}

const OTP_TTL_S = 5 * 60;

export function createAuthHandler(db: Db) {
  /** One-time token hashes already redeemed (single use, like GoTrue). Cleared on restart, which also expires them. */
  const redeemed = new Set<string>();

  async function loadUser(id: string): Promise<UserRow | null> {
    const r = await db.query<UserRow>(`select ${USER_COLS} from auth.users where id = $1::uuid and deleted_at is null`, [id]);
    return r.rows[0] ?? null;
  }

  function sessionFor(u: UserRow, sessionId: string = randomUUID()) {
    const user = toUser(u);
    const now = Math.floor(Date.now() / 1000);
    const access = signJwt(
      {
        iss: `${API_URL}/auth/v1`,
        aud: 'authenticated',
        sub: u.id,
        email: u.email ?? '',
        phone: u.phone ?? '',
        app_metadata: user.app_metadata,
        user_metadata: user.user_metadata,
        role: 'authenticated',
        aal: 'aal1',
        amr: [{ method: 'password', timestamp: now }],
        session_id: sessionId,
        is_anonymous: false,
      },
      ACCESS_TOKEN_TTL_S,
    );
    // Stateless refresh token: reusable until it expires, so concurrent refreshes (middleware + RSC) never race.
    const refresh = signJwt({ typ: 'refresh', sub: u.id, sid: sessionId, jti: randomUUID() }, REFRESH_TOKEN_TTL_S);
    return {
      access_token: access,
      token_type: 'bearer',
      expires_in: ACCESS_TOKEN_TTL_S,
      expires_at: now + ACCESS_TOKEN_TTL_S,
      refresh_token: refresh,
      user,
    };
  }

  function assertSignInAllowed(u: UserRow) {
    if (u.banned_until && new Date(u.banned_until).getTime() > Date.now()) throw authError(400, 'user_banned', 'User is banned');
    if (!u.email_confirmed_at) throw authError(400, 'email_not_confirmed', 'Email not confirmed');
  }

  function requireUser(req: Req) {
    const who = principalFrom(req, 'auth');
    if (who.role !== 'authenticated' || !who.sub) throw authError(401, 'bad_jwt', 'invalid claim: missing sub claim');
    return who.sub;
  }

  function requireAdmin(req: Req) {
    const who = principalFrom(req, 'auth');
    if (who.role !== 'service_role') throw authError(403, 'not_admin', 'User not allowed');
  }

  async function createUser(body: Record<string, unknown>): Promise<UserRow> {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !/^\S+@\S+$/.test(email)) throw authError(422, 'validation_failed', 'Unable to validate email address: invalid format');
    if (password && password.length < 6) throw authError(422, 'weak_password', 'Password should be at least 6 characters.');
    const dupe = await db.query(`select 1 from auth.users where lower(email) = $1 and deleted_at is null`, [email]);
    if (dupe.rows.length) throw authError(422, 'email_exists', 'A user with this email address has already been registered');
    const confirmed = body.email_confirm === true || body.email_confirmed === true;
    const r = await db.query<UserRow>(
      `insert into auth.users (email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, phone)
       values ($1, case when $2 = '' then null else extensions.crypt($2, extensions.gen_salt('bf', 8)) end,
               case when $3::boolean then now() end,
               '{"provider":"email","providers":["email"]}'::jsonb || coalesce($4::jsonb, '{}'::jsonb),
               coalesce($5::jsonb, '{}'::jsonb), nullif($6, ''))
       returning ${USER_COLS}`,
      [email, password, confirmed, body.app_metadata ? JSON.stringify(body.app_metadata) : null, body.user_metadata ? JSON.stringify(body.user_metadata) : null, typeof body.phone === 'string' ? body.phone : ''],
    );
    return r.rows[0];
  }

  async function updateUser(id: string, body: Record<string, unknown>, admin: boolean): Promise<UserRow> {
    const existing = await loadUser(id);
    if (!existing) throw authError(404, 'user_not_found', 'User not found');
    const sets: string[] = [];
    const args: unknown[] = [id];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      sets.push(sql.replace('?', `$${args.length}`));
    };
    if (typeof body.email === 'string') {
      const email = body.email.trim().toLowerCase();
      const dupe = await db.query(`select 1 from auth.users where lower(email) = $1 and id <> $2::uuid and deleted_at is null`, [email, id]);
      if (dupe.rows.length) throw authError(422, 'email_exists', 'A user with this email address has already been registered');
      add('email = ?', email);
    }
    if (typeof body.password === 'string') {
      if (body.password.length < 6) throw authError(422, 'weak_password', 'Password should be at least 6 characters.');
      add(`encrypted_password = extensions.crypt(?, extensions.gen_salt('bf', 8))`, body.password);
    }
    if (body.user_metadata && typeof body.user_metadata === 'object') add(`raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || ?::jsonb`, JSON.stringify(body.user_metadata));
    if (admin) {
      if (body.app_metadata && typeof body.app_metadata === 'object') add(`raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || ?::jsonb`, JSON.stringify(body.app_metadata));
      if (typeof body.ban_duration === 'string') add('banned_until = ?::timestamptz', banUntil(body.ban_duration));
      if (body.email_confirm === true) sets.push('email_confirmed_at = coalesce(email_confirmed_at, now())');
      if (typeof body.phone === 'string') add('phone = nullif(?, \'\')', body.phone);
    }
    if (sets.length) await db.query(`update auth.users set ${sets.join(', ')}, updated_at = now() where id = $1::uuid`, args);
    return (await loadUser(id))!;
  }

  async function handle(req: Req, sub: string): Promise<Res> {
    const path = sub.replace(/\/+$/, '');
    const method = req.method;

    if (path === '/health') return json(200, { version: 'local', name: 'GoTrue', description: 'INDFURN local Supabase stand-in' });
    if (path === '/settings') {
      return json(200, {
        external: { email: true, phone: false },
        disable_signup: true,
        mailer_autoconfirm: true,
        phone_autoconfirm: false,
        sms_provider: '',
        saml_enabled: false,
      });
    }
    if (path === '/.well-known/jwks.json') return json(200, { keys: [] });

    if (path === '/token' && method === 'POST') {
      const grant = req.url.searchParams.get('grant_type');
      const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
      if (grant === 'password') {
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!email || !password) throw authError(400, 'validation_failed', 'Missing email or password');
        const r = await db.query<UserRow & { ok: boolean }>(
          `select ${USER_COLS}, (encrypted_password is not null and extensions.crypt($2, encrypted_password) = encrypted_password) as ok
             from auth.users where lower(email) = $1 and deleted_at is null`,
          [email, password],
        );
        const u = r.rows[0];
        if (!u || !u.ok) throw authError(400, 'invalid_credentials', 'Invalid login credentials');
        assertSignInAllowed(u);
        await db.query(`update auth.users set last_sign_in_at = now() where id = $1::uuid`, [u.id]);
        return json(200, sessionFor({ ...u, last_sign_in_at: new Date().toISOString() }));
      }
      if (grant === 'refresh_token') {
        const token = typeof body.refresh_token === 'string' ? body.refresh_token : '';
        const v = verifyJwt(token);
        if (!v.ok || v.claims.typ !== 'refresh' || typeof v.claims.sub !== 'string') {
          throw authError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        }
        const u = await loadUser(v.claims.sub);
        if (!u) throw authError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        assertSignInAllowed(u);
        return json(200, sessionFor(u, typeof v.claims.sid === 'string' ? v.claims.sid : randomUUID()));
      }
      throw authError(400, 'validation_failed', `unsupported_grant_type: ${grant ?? 'none'}`);
    }

    if (path === '/user') {
      if (method === 'GET') {
        const id = requireUser(req);
        const u = await loadUser(id);
        if (!u) throw authError(403, 'user_not_found', 'User from sub claim in JWT does not exist');
        return json(200, toUser(u));
      }
      if (method === 'PUT') {
        const id = requireUser(req);
        const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
        return json(200, toUser(await updateUser(id, body, false)));
      }
    }

    // verifyOtp({ type: 'magiclink' | 'email', token_hash }): exchanges a one-time token (from admin.generateLink) for a session
    if (path === '/verify' && method === 'POST') {
      const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
      const v = verifyJwt(typeof body.token_hash === 'string' ? body.token_hash : '');
      if (!v.ok || v.claims.typ !== 'otp' || typeof v.claims.sub !== 'string' || typeof v.claims.jti !== 'string') {
        throw authError(403, 'otp_expired', 'Email link is invalid or has expired');
      }
      if (redeemed.has(v.claims.jti)) throw authError(403, 'otp_expired', 'Email link is invalid or has expired');
      redeemed.add(v.claims.jti);
      const u = await loadUser(v.claims.sub);
      if (!u) throw authError(403, 'otp_expired', 'Email link is invalid or has expired');
      assertSignInAllowed(u);
      await db.query(`update auth.users set last_sign_in_at = now() where id = $1::uuid`, [u.id]);
      return json(200, sessionFor({ ...u, last_sign_in_at: new Date().toISOString() }));
    }

    if (path === '/logout' && method === 'POST') {
      principalFrom(req, 'auth');
      return { status: 204 };
    }

    if (path === '/signup' && method === 'POST') throw authError(422, 'signup_disabled', 'Signups not allowed for this instance');

    if ((path === '/recover' || path === '/magiclink' || path === '/otp') && method === 'POST') {
      const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
      console.log(`[local-supabase] ${path.slice(1)} requested for ${String(body.email ?? '?')}: no email is sent locally. Reset passwords from /admin/employees.`);
      return json(200, {});
    }

    if (path === '/admin/generate_link' && method === 'POST') {
      requireAdmin(req);
      const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const type = typeof body.type === 'string' ? body.type : 'magiclink';
      if (!['magiclink', 'recovery', 'signup', 'invite'].includes(type)) throw authError(400, 'validation_failed', `unsupported link type '${type}'`);
      const found = await db.query<UserRow>(`select ${USER_COLS} from auth.users where lower(email) = $1 and deleted_at is null`, [email]);
      const u = found.rows[0];
      if (!u) throw authError(404, 'user_not_found', 'User not found');
      const hashed = signJwt({ typ: 'otp', sub: u.id, ev: type, jti: randomUUID() }, OTP_TTL_S);
      return json(200, {
        ...toUser(u),
        action_link: `${API_URL}/auth/v1/verify?token=${hashed}&type=${type}`,
        email_otp: '000000',
        hashed_token: hashed,
        redirect_to: typeof body.redirect_to === 'string' ? body.redirect_to : '',
        verification_type: type,
      });
    }

    // ---- admin API (service role only) ----
    if (path.startsWith('/admin/users')) {
      requireAdmin(req);
      const idMatch = path.match(/^\/admin\/users\/([0-9a-fA-F-]{36})$/);
      if (path === '/admin/users' && method === 'POST') {
        const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
        return json(200, toUser(await createUser(body)));
      }
      if (path === '/admin/users' && method === 'GET') {
        const page = Math.max(1, Number(req.url.searchParams.get('page')) || 1);
        const perPage = Math.min(1000, Math.max(1, Number(req.url.searchParams.get('per_page')) || 50));
        const total = Number((await db.query<{ n: number }>(`select count(*)::int as n from auth.users where deleted_at is null`)).rows[0].n);
        const r = await db.query<UserRow>(`select ${USER_COLS} from auth.users where deleted_at is null order by created_at limit $1 offset $2`, [perPage, (page - 1) * perPage]);
        return json(200, { users: r.rows.map(toUser), aud: 'authenticated', total, nextPage: page * perPage < total ? page + 1 : null, lastPage: Math.max(1, Math.ceil(total / perPage)) });
      }
      if (idMatch && method === 'GET') {
        const u = await loadUser(idMatch[1]);
        if (!u) throw authError(404, 'user_not_found', 'User not found');
        return json(200, toUser(u));
      }
      if (idMatch && method === 'PUT') {
        const body = (parseJsonBody<Record<string, unknown>>(req) ?? {}) as Record<string, unknown>;
        return json(200, toUser(await updateUser(idMatch[1], body, true)));
      }
      if (idMatch && method === 'DELETE') {
        const u = await loadUser(idMatch[1]);
        if (!u) throw authError(404, 'user_not_found', 'User not found');
        await db.query(`delete from auth.users where id = $1::uuid`, [idMatch[1]]);
        return json(200, {});
      }
    }

    throw new HttpError(404, { code: 404, error_code: 'not_found', msg: `Not found: ${method} /auth/v1${sub}` });
  }

  return { handle };
}
