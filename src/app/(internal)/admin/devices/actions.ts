'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { sessionIdOf } from '@/lib/device/device-key';
import { readDeviceKey, sessionMatchesCookie } from '@/lib/device/lock';
import { generatePairingCode, hashPairingCode } from '@/lib/device/pairing';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/** Owner only. Every write is an owner RPC made with the owner's own session, so Postgres checks again. */

export async function setLockMode(mode: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.enum(['off', 'audit', 'enforce']).safeParse(mode);
  if (!parsed.success) return { ok: false, error: 'Unknown lock mode.' };

  const supabase = await createClient();
  if (parsed.data === 'enforce') {
    // The database checks that this session is registered; only the server can also see the device cookie.
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const sessionId = sessionIdOf(session?.access_token);
    if (!sessionId || !(await sessionMatchesCookie(sessionId, auth.profile.id, await readDeviceKey()))) {
      return {
        ok: false,
        error: 'This browser is not your registered device, so turning the lock on would lock you out. Sign out and sign in again. If this continues, reset your device under Staff, sign in and switch again.',
      };
    }
  }
  const { error } = await supabase.rpc('admin_set_device_lock_mode', { p_mode: parsed.data });
  if (error) return { ok: false, error: dbMessage(error) };
  // The mode is shown on this page and in Home's blocked-sign-ins card; no shell data (customer strip, badges, nav) depends on it.
  revalidatePath('/admin/devices');
  revalidatePath('/');
  return { ok: true };
}

/** The code is returned once and only its hash is stored. */
export async function createTabletCode(label: unknown): Promise<ActionResult<{ code: string; expiresAt: string }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.string().trim().min(2).max(60).safeParse(label);
  if (!parsed.success) return { ok: false, error: 'Name the tablet (2 to 60 characters).' };
  const code = generatePairingCode();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_create_pairing_code', { p_label: parsed.data, p_code_hash: hashPairingCode(code) });
  if (error) return { ok: false, error: dbMessage(error) };
  return { ok: true, data: { code, expiresAt: String(data) } };
}

export async function revokeSharedTablet(id: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return { ok: false, error: 'This tablet could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_revoke_shared_device', { p_id: parsed.data });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/devices');
  return { ok: true };
}

export async function signOutEveryone(): Promise<ActionResult<{ count: number }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_sign_out_everyone');
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/devices');
  return { ok: true, data: { count: Number(data ?? 0) } };
}
