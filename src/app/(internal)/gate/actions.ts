'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { lookupGatePassByToken } from '@/lib/despatch';
import { normalizeVehicleNumber, parseGatePassQr, type DespatchPass } from '@/lib/despatch-shared';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const PHOTO_PATH_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$/;

const vehicleLogSchema = z.object({
  direction: z.enum(['IN', 'OUT']),
  vehicleNumber: z
    .string()
    .transform(normalizeVehicleNumber)
    .pipe(z.string().min(4, 'Enter vehicle registration number (min 4 characters)').max(24)),
  platePhotoPath: z.string().regex(PHOTO_PATH_RE, 'Capture a clear number plate photo first'),
  driverName: z.string().trim().max(100).optional(),
  purpose: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(500).optional(),
});

export async function saveGateVehicleLogAction(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('gate_security');
  if (!auth.ok) return auth;
  const parsed = vehicleLogSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the gate entry fields.' };

  const d = parsed.data;
  if (!d.platePhotoPath.startsWith(`${auth.profile.id}/`)) {
    return { ok: false, error: 'Gate number plate photos must belong to your own folder.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.from('gate_vehicle_logs').insert({
    direction: d.direction,
    vehicle_number: d.vehicleNumber,
    plate_photo_path: d.platePhotoPath,
    driver_name: d.driverName || null,
    purpose: d.purpose || null,
    notes: d.notes || null,
    logged_by: auth.profile.id,
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath('/gate');
  revalidatePath('/despatch');
  return { ok: true };
}

export async function lookupGatePassAction(rawQr: string): Promise<ActionResult<DespatchPass>> {
  const auth = await authorizePermission('gate_security');
  if (!auth.ok) return auth;

  const token = parseGatePassQr(rawQr);
  if (!token) return { ok: false, error: 'Not an INDFURN Gate Pass QR code.' };

  try {
    const pass = await lookupGatePassByToken(token);
    if (!pass) return { ok: false, error: 'Gate Pass not found.' };
    return { ok: true, data: pass };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not check Gate Pass QR.' };
  }
}

const confirmExitSchema = z.object({
  gateToken: z.string().min(16).max(160),
  vehicleNumber: z
    .string()
    .transform(normalizeVehicleNumber)
    .pipe(z.string().min(4, 'Enter outgoing vehicle registration number').max(24)),
  platePhotoPath: z.string().regex(PHOTO_PATH_RE, 'Capture the outgoing number plate photo first'),
  notes: z.string().trim().max(500).optional(),
});

export async function confirmGateExitAction(
  input: unknown,
): Promise<ActionResult<{ passId: string; passNumber: string; vehicleNumber: string; exitedAt: string }>> {
  const auth = await authorizePermission('gate_security');
  if (!auth.ok) return auth;
  const parsed = confirmExitSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the exit confirmation fields.' };

  const d = parsed.data;
  const cleanToken = parseGatePassQr(d.gateToken);
  if (!cleanToken) return { ok: false, error: 'Invalid Gate Pass QR token.' };
  if (!d.platePhotoPath.startsWith(`${auth.profile.id}/`)) {
    return { ok: false, error: 'Gate number plate photos must belong to your own folder.' };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('confirm_gate_despatch_exit', {
    p_gate_token: cleanToken,
    p_vehicle_number: d.vehicleNumber,
    p_plate_photo_path: d.platePhotoPath,
    p_notes: d.notes || null,
  });
  if (error || !data) return { ok: false, error: error?.message ?? 'Could not confirm gate exit.' };

  const row = data as Record<string, unknown>;
  revalidatePath('/gate');
  revalidatePath('/despatch');
  revalidatePath('/orders');
  return {
    ok: true,
    data: {
      passId: String(row.pass_id ?? ''),
      passNumber: String(row.pass_number ?? ''),
      vehicleNumber: String(row.vehicle_number ?? d.vehicleNumber),
      exitedAt: String(row.exited_at ?? new Date().toISOString()),
    },
  };
}
