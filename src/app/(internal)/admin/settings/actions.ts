'use server';

import { revalidatePath } from 'next/cache';
import { authorize } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { discountCapsSchema, settingsSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';

/**
 * Owner only: company profile, bank details, terms and the advance rate (RLS: settings_admin_write).
 * The Home banners live in /admin/products/banners (catalogue editors may change those, and only those).
 */
export async function saveSettings(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };

  const rows = Object.entries(parsed.data).map(([key, value]) => ({ key, value }));
  const supabase = await createClient();
  const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'key' });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/settings');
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
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/settings');
  revalidatePath('/orders', 'layout');
  return { ok: true };
}
