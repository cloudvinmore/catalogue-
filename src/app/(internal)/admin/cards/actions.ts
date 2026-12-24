'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { CARD_REPLACE_REASONS } from '@/lib/staff-cards-shared';
import { createClient } from '@/lib/supabase/server';
import { dbMessage } from '@/lib/db-messages';
import type { ActionResult } from '@/lib/utils';

const tokenSchema = z.string().trim().toLowerCase().regex(/^[0-9a-f]{48}$/, 'That card could not be found. Reload the page.');
const uuidSchema = z.string().uuid();

function refreshCardRoutes() {
  revalidatePath('/admin/cards');
  revalidatePath('/admin/employees');
  revalidatePath('/admin/staff-media');
  revalidatePath('/team');
}

export async function setCardPaused(token: string, status: 'ACTIVE' | 'PAUSED', note?: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsedToken = tokenSchema.safeParse(token);
  if (!parsedToken.success) return { ok: false, error: 'That card could not be found. Reload the page.' };
  if (status !== 'ACTIVE' && status !== 'PAUSED') return { ok: false, error: 'Invalid status.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('owner_set_staff_card_status', {
    p_token: parsedToken.data,
    p_status: status,
    p_note: note?.trim() || null,
  });
  if (error) return { ok: false, error: dbMessage(error, 'Could not update card status.') };
  refreshCardRoutes();
  return { ok: true };
}

export async function replaceStaffCard(input: {
  profileId: string;
  reason: string;
  note?: string;
  batchLabel?: string;
}): Promise<ActionResult<{ newToken: string }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z
    .object({
      profileId: uuidSchema,
      reason: z.enum(CARD_REPLACE_REASONS),
      note: z.string().trim().max(240).optional(),
      batchLabel: z.string().trim().max(120).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('owner_replace_staff_card', {
    p_profile_id: parsed.data.profileId,
    p_reason: parsed.data.reason,
    p_note: parsed.data.note || null,
    p_batch_label: parsed.data.batchLabel || null,
  });
  if (error) return { ok: false, error: dbMessage(error, 'Could not replace card.') };
  refreshCardRoutes();
  return { ok: true, data: { newToken: String(data ?? '') } };
}

export async function restoreStaffCard(token: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsedToken = tokenSchema.safeParse(token);
  if (!parsedToken.success) return { ok: false, error: 'That card could not be found. Reload the page.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('owner_restore_staff_card', { p_token: parsedToken.data });
  if (error) return { ok: false, error: dbMessage(error, 'Could not restore card.') };
  refreshCardRoutes();
  return { ok: true };
}

export async function reassignStaffCard(input: { token: string; newProfileId: string; note?: string }): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z
    .object({
      token: tokenSchema,
      newProfileId: uuidSchema,
      note: z.string().trim().max(240).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the selected staff member.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('owner_reassign_staff_card', {
    p_token: parsed.data.token,
    p_new_profile_id: parsed.data.newProfileId,
    p_note: parsed.data.note || null,
  });
  if (error) return { ok: false, error: dbMessage(error, 'Could not reassign card.') };
  refreshCardRoutes();
  return { ok: true };
}

export async function updateStaffCardMeta(input: {
  token: string;
  batchLabel?: string;
  redirectUrl?: string;
  customMetaJson?: string;
}): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsedToken = tokenSchema.safeParse(input.token);
  if (!parsedToken.success) return { ok: false, error: 'That card could not be found. Reload the page.' };

  const redirectUrl = input.redirectUrl?.trim() || '';
  if (redirectUrl) {
    try {
      const u = new URL(redirectUrl);
      if (u.protocol !== 'https:' || /\s/.test(redirectUrl)) {
        return { ok: false, error: 'Redirect link must start with https:// and contain no spaces.' };
      }
    } catch {
      return { ok: false, error: 'Enter a valid https:// redirect URL.' };
    }
  }

  let customMeta: Record<string, unknown> = {};
  const rawJson = input.customMetaJson?.trim();
  if (rawJson) {
    try {
      const parsedJson = JSON.parse(rawJson) as unknown;
      if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
        return { ok: false, error: 'Custom fields must be a JSON object (e.g. {"branch":"Kochi"}).' };
      }
      customMeta = parsedJson as Record<string, unknown>;
    } catch {
      return { ok: false, error: 'Custom fields JSON could not be parsed.' };
    }
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('owner_update_staff_card_meta', {
    p_token: parsedToken.data,
    p_batch_label: input.batchLabel?.trim() || null,
    p_redirect_url: redirectUrl || null,
    p_custom_meta: customMeta,
  });
  if (error) return { ok: false, error: dbMessage(error, 'Could not update card metadata.') };
  refreshCardRoutes();
  return { ok: true };
}
