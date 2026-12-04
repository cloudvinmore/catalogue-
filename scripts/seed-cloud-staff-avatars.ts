/**
 * One-off TEST data for Supabase Cloud (not committed): a stock portrait for every ACTIVE, non-owner person.
 *
 *   npx tsx scripts/seed-cloud-staff-avatars.ts            dry run: who gets which portrait, nothing uploaded
 *   npx tsx scripts/seed-cloud-staff-avatars.ts --yes      upload + set profiles.avatar_path, then verify one signed URL
 *   npx tsx scripts/seed-cloud-staff-avatars.ts --remove   undo: delete <id>/avatar.webp and clear avatar_path where it points there
 *
 * Portraits: RandomUser studio headshots (https://randomuser.me, free to use), screened by hand (no sunglasses, selfies,
 * joke poses or duplicates). Which pool a person draws from is set in staff-data/avatar-portraits.csv
 * (employee_code,portrait,name; portrait = men | women), git-ignored, edit it and re-run to change anyone's photo.
 * Files: <id>/avatar.webp in the private staff-avatars bucket (the 014 trigger accepts <id>/<name>.webp), WebP under 150 KB.
 * Never touches inactive people or the owner. Uses the service role from .env.local.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local', quiet: true });

const BUCKET = 'staff-avatars';
const DIR = path.resolve('.local-supabase', 'cloud-demo-avatars');
const MAP_FILE = path.resolve('staff-data', 'avatar-portraits.csv');
const POOL: Record<'men' | 'women', number[]> = {
  men: [1, 4, 5, 7, 8, 9, 10, 11, 13, 14, 16, 18, 19, 20, 21, 22, 24, 26, 28, 29, 30, 31, 32, 33, 35, 36, 37, 39, 42, 43, 44, 45, 46, 47, 48, 49],
  women: [2, 8, 4, 3, 1, 6],
};

async function portrait(kind: 'men' | 'women', n: number): Promise<Buffer> {
  const file = path.join(DIR, 'ru', kind, `${n}.jpg`);
  if (!fs.existsSync(file)) {
    const res = await fetch(`https://randomuser.me/api/portraits/${kind}/${n}.jpg`);
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/jpeg')) throw new Error(`Download ${kind}/${n} failed: ${res.status}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return fs.readFileSync(file);
}

async function toWebp(input: Buffer): Promise<Buffer> {
  for (const quality of [86, 78, 70, 60, 50]) {
    const out = await sharp(input).rotate().resize(600, 600, { fit: 'cover', withoutEnlargement: true }).webp({ quality }).toBuffer();
    if (out.length < 150 * 1024) return out;
  }
  throw new Error('Could not get a portrait under 150 KB');
}

function readMap(): Map<string, 'men' | 'women'> {
  if (!fs.existsSync(MAP_FILE)) throw new Error(`Missing ${MAP_FILE} (employee_code,portrait[,name]).`);
  const map = new Map<string, 'men' | 'women'>();
  for (const line of fs.readFileSync(MAP_FILE, 'utf8').split(/\r?\n/).slice(1)) {
    const [code, kind] = line.split(',').map((s) => s.trim());
    if (!code) continue;
    if (kind !== 'men' && kind !== 'women') throw new Error(`${MAP_FILE}: ${code} portrait must be men or women`);
    map.set(code.toUpperCase(), kind);
  }
  return map;
}

async function main() {
  const args = process.argv.slice(2);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.');
  if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('.env.local points at a local Supabase: this script is for the Cloud project.');
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: people, error } = await db
    .from('profiles')
    .select('id, employee_code, full_name, avatar_path')
    .eq('is_active', true)
    .neq('role', 'super_admin')
    .order('employee_code');
  if (error) throw new Error(`Reading profiles failed: ${error.message}`);
  const staff = people ?? [];
  console.log(`${new URL(url).host}: ${staff.length} active non-owner people`);

  if (args.includes('--remove')) {
    let n = 0;
    for (const p of staff) {
      const name = `${p.id}/avatar.webp`;
      if (p.avatar_path !== name) continue;
      const del = await db.storage.from(BUCKET).remove([name]);
      if (del.error) throw new Error(`${p.employee_code}: ${del.error.message}`);
      const upd = await db.from('profiles').update({ avatar_path: null }).eq('id', p.id).eq('avatar_path', name);
      if (upd.error) throw new Error(`${p.employee_code}: ${upd.error.message}`);
      n++;
    }
    console.log(`Removed ${n} test portraits.`);
    return;
  }

  const map = readMap();
  const missing = staff.filter((p) => !map.has(p.employee_code));
  if (missing.length) throw new Error(`Add these to ${MAP_FILE}: ${missing.map((p) => p.employee_code).join(', ')}`);
  const next = { men: 0, women: 0 };
  const plan = staff.map((p) => {
    const kind = map.get(p.employee_code)!;
    const n = POOL[kind][next[kind]++];
    if (n === undefined) throw new Error(`Not enough ${kind} portraits in the pool (${POOL[kind].length}).`);
    return { ...p, kind, n };
  });

  fs.mkdirSync(DIR, { recursive: true });
  let maxKb = 0;
  for (const p of plan) {
    const webp = await toWebp(await portrait(p.kind, p.n));
    const meta = await sharp(webp).metadata();
    if (meta.format !== 'webp') throw new Error(`${p.employee_code}: not a WebP`);
    fs.writeFileSync(path.join(DIR, `${p.employee_code}.webp`), webp);
    maxKb = Math.max(maxKb, webp.length / 1024);
    console.log(`  ${p.employee_code.padEnd(7)} ${p.kind}/${String(p.n).padEnd(3)} ${meta.width}x${meta.height} ${(webp.length / 1024).toFixed(1)} KB${p.avatar_path ? `  (replaces ${p.avatar_path})` : ''}`);
  }
  console.log(`${plan.length} WebP portraits in ${DIR} (largest ${maxKb.toFixed(1)} KB)`);
  if (!args.includes('--yes')) {
    console.log('Dry run: nothing uploaded. Re-run with --yes to upload.');
    return;
  }

  let done = 0;
  for (const p of plan) {
    const name = `${p.id}/avatar.webp`;
    const up = await db.storage.from(BUCKET).upload(name, fs.readFileSync(path.join(DIR, `${p.employee_code}.webp`)), { contentType: 'image/webp', upsert: true });
    if (up.error) throw new Error(`${p.employee_code} upload: ${up.error.message}`);
    const upd = await db.from('profiles').update({ avatar_path: name }).eq('id', p.id).eq('is_active', true).neq('role', 'super_admin');
    if (upd.error) throw new Error(`${p.employee_code} profile: ${upd.error.message}`);
    // The old photo (a different file in the same folder) is no longer referenced: remove it.
    if (p.avatar_path && p.avatar_path !== name && p.avatar_path.startsWith(`${p.id}/`)) await db.storage.from(BUCKET).remove([p.avatar_path]);
    done++;
  }

  const { count } = await db
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true)
    .neq('role', 'super_admin')
    .like('avatar_path', '%/avatar.webp');
  console.log(`Uploaded ${done}; active non-owner profiles now pointing at <id>/avatar.webp: ${count}`);

  const first = plan[0];
  const signed = await db.storage.from(BUCKET).createSignedUrl(`${first.id}/avatar.webp`, 600);
  if (signed.error || !signed.data) throw new Error(`Signing failed: ${signed.error?.message}`);
  const res = await fetch(signed.data.signedUrl);
  const body = Buffer.from(await res.arrayBuffer());
  const fmt = (await sharp(body).metadata()).format;
  console.log(`Signed URL check (${first.employee_code}): HTTP ${res.status}, ${res.headers.get('content-type')}, ${(body.length / 1024).toFixed(1)} KB, decodes as ${fmt}`);
}

main().catch((e) => {
  console.error(`\nFailed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
