'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { LOOSE_PIECE_RULE_CACHE_TAG } from '@/lib/global-cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { MAX_LOOSE_PCT, round2 } from '@/lib/money';
import { createClient } from '@/lib/supabase/server';
import { discountCapsSchema, settingsSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/**
 * Owner only: company profile, bank details and terms (RLS: settings_admin_write).
 * The Home banners live in /admin/products/banners (catalogue editors may change those, and only those).
 */
export async function saveSettings(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };

  const rows = Object.entries(parsed.data).map(([key, value]) => ({ key, value }));
  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/settings');
  return { ok: true };
}

/**
 * Owner only: whether salespeople may approve the dealers they invited, with MRP only (043). The database reads this
 * setting on every approval, so switching it off stops them at once.
 */
export async function saveSalespersonDealerApproval(enabled: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.boolean().safeParse(enabled);
  if (!parsed.success) return { ok: false, error: 'Choose on or off.' };

  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert({ key: 'salesperson_dealer_approval', value: { enabled: parsed.data } }, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  // The whole shell: Home, Pending and its badge all follow this switch.
  revalidatePath('/', 'layout');
  return { ok: true };
}

const dealerComplaintsGateSchema = z.object({
  enabled: z.boolean(),
  pilotIds: z.array(z.string().uuid()).max(500, 'That is too many pilot firms.'),
});

/**
 * Owner only: whether dealers see and can register complaints, for every firm or only the pilot firms (044). The database
 * reads this setting on every new complaint, so closing it stops them at once.
 */
export async function saveDealerComplaintsGate(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = dealerComplaintsGateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the pilot firms.' };

  const value = { enabled: parsed.data.enabled, pilot_org_ids: [...new Set(parsed.data.pilotIds)] };
  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert({ key: 'dealer_complaints', value }, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/settings');
  return { ok: true };
}

/** Owner only: how many hours a picked-up return may wait before the warehouse manager is alerted (047). Read at each pickup. */
export async function saveReturnSla(hours: number): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.number().int().min(1).max(720).safeParse(hours);
  if (!parsed.success) return { ok: false, error: 'Enter whole hours from 1 to 720.' };

  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert({ key: 'return_sla', value: { hours: parsed.data } }, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/settings');
  return { ok: true };
}

/** Owner only: the percentage loose pieces carry on dealer-price quotations (058). Drafts follow it; issued ones never change. */
export async function saveLoosePieceRule(pct: number): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.number().min(0).max(MAX_LOOSE_PCT).safeParse(pct);
  if (!parsed.success) return { ok: false, error: `Enter a percentage from 0 to ${MAX_LOOSE_PCT}.` };

  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert({ key: 'loose_piece_rule', value: { pct: round2(parsed.data) } }, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidateTag(LOOSE_PIECE_RULE_CACHE_TAG);
  revalidatePath('/admin/settings');
  revalidatePath('/orders', 'layout');
  return { ok: true };
}

/** Owner only: how much staff and managers may discount before an approval is needed. The database reads this setting. */
export async function saveDiscountCaps(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = discountCapsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the limits.' };

  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert({ key: 'discount_caps', value: parsed.data }, { onConflict: 'key' });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/settings');
  revalidatePath('/orders', 'layout');
  return { ok: true };
}

/**
 * Owner only: whether Digital Marketing may include DOJ, blood group and emergency phone in PVC print exports (061).
 * Off by default; hidden personal mobile numbers stay excluded regardless, and every bulk export is audit-logged.
 */
export async function saveMediaPrintCardDetails(enabled: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.boolean().safeParse(enabled);
  if (!parsed.success) return { ok: false, error: 'Choose on or off.' };

  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert(
    { key: 'allow_media_print_card_details', value: { enabled: parsed.data } },
    { onConflict: 'key' },
  );
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/account');
  revalidatePath('/admin/staff-media');
  revalidatePath('/admin/cards');
  return { ok: true };
}
