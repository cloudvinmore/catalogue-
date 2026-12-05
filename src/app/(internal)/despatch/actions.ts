'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { updateWarehouseDespatch } from '@/lib/despatch';
import { normalizeVehicleNumber, type DespatchPass } from '@/lib/despatch-shared';
import type { ActionResult } from '@/lib/utils';

const saveSchema = z.object({
  passId: z.string().uuid(),
  packedItems: z.record(z.string(), z.boolean()).default({}),
  vehicleNumber: z.string().max(24).default(''),
  driverName: z.string().trim().max(100).default(''),
  driverPhone: z.string().trim().max(20).default(''),
  warehouseNote: z.string().trim().max(500).default(''),
  issuePass: z.boolean().default(false),
});

export async function saveDespatchPackingAction(input: unknown): Promise<ActionResult<DespatchPass>> {
  const auth = await authorizePermission('manage_despatch');
  if (!auth.ok) return auth;
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid despatch input.' };

  const d = parsed.data;
  const vehicle = normalizeVehicleNumber(d.vehicleNumber);
  if (d.issuePass && vehicle.length < 4) {
    return { ok: false, error: 'Enter the vehicle registration number (at least 4 characters) before issuing a Gate Pass.' };
  }

  try {
    const pass = await updateWarehouseDespatch({
      passId: d.passId,
      packedItems: d.packedItems,
      vehicleNumber: vehicle || '',
      driverName: d.driverName,
      driverPhone: d.driverPhone,
      warehouseNote: d.warehouseNote,
      issuePass: d.issuePass,
    });
    revalidatePath('/despatch');
    revalidatePath('/gate');
    revalidatePath('/orders');
    return { ok: true, data: pass };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not update despatch pass.' };
  }
}
