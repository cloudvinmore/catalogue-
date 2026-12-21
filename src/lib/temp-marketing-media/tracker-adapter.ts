import 'server-only';
import type { createClient } from '@/lib/supabase/server';
import type { TempMediaFlag } from './types';

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export type TrackerStatusRecord = {
  photo_done: boolean;
  details_pending: boolean;
};

const TABLE = 'temp_marketing_media_status' as const;

/** Detects when migration 056 has not been applied in Cloud Supabase yet. */
export function isMissingTrackerTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /temp_marketing_media_status.*(does not exist|schema cache)/i.test(error.message ?? '');
}

/**
 * Isolated read adapter for `public.temp_marketing_media_status`.
 * Gracefully reports `ready: false` when migration 056 hasn't been applied yet so photo uploads keep working.
 */
export async function readTempMediaStatuses(
  supabase: SupabaseServerClient,
): Promise<{ ready: boolean; map: Map<string, TrackerStatusRecord> }> {
  const { data, error } = await supabase
    .from(TABLE)
    .select('product_id, photo_done, details_pending')
    .limit(5000);

  if (error) {
    if (isMissingTrackerTableError(error)) return { ready: false, map: new Map() };
    throw new Error(error.message);
  }

  const map = new Map<string, TrackerStatusRecord>();
  for (const row of (data ?? []) as { product_id: string; photo_done: boolean; details_pending: boolean }[]) {
    map.set(row.product_id, { photo_done: row.photo_done, details_pending: row.details_pending });
  }
  return { ready: true, map };
}

/** Isolated write adapter for `public.temp_marketing_media_status` (RLS enforces Digital Marketing only). */
export async function upsertTempMediaStatus(
  supabase: SupabaseServerClient,
  input: { productId: string; flag: TempMediaFlag; value: boolean; updatedBy: string },
): Promise<{ ok: true } | { ok: false; missingTable?: boolean; error: string }> {
  const { error } = await supabase
    .from(TABLE)
    .upsert(
      {
        product_id: input.productId,
        [input.flag]: input.value,
        updated_by: input.updatedBy,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'product_id' },
    );

  if (error) {
    if (isMissingTrackerTableError(error)) {
      return {
        ok: false,
        missingTable: true,
        error: 'Tracking table is not set up yet. Apply migration 056 in Cloud Supabase SQL Editor.',
      };
    }
    if (error.code === '42501') {
      return { ok: false, error: 'Your account is not allowed to update media tracking.' };
    }
    return { ok: false, error: 'Status was not saved. Try again.' };
  }

  return { ok: true };
}
