import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths, signPrivatePaths } from '@/lib/products';
import {
  parseGatePassQr,
  type DespatchPass,
  type DespatchPassItem,
  type DespatchPassStatus,
  type GateDirection,
  type GateVehicleLogEntry,
} from '@/lib/despatch-shared';

type RawRow = Record<string, unknown>;

function mapRawPass(raw: RawRow, urls: Record<string, string>): DespatchPass {
  const rawItems = Array.isArray(raw.items) ? (raw.items as RawRow[]) : [];
  const items: DespatchPassItem[] = rawItems.map((it) => {
    const imgPath = typeof it.image_path === 'string' && it.image_path ? it.image_path : null;
    return {
      itemId: String(it.item_id ?? ''),
      productName: String(it.product_name ?? 'Product'),
      colorName: typeof it.color_name === 'string' && it.color_name ? it.color_name : null,
      sku: String(it.sku ?? ''),
      qty: Math.max(0, Number(it.qty ?? 0)),
      imagePath: imgPath,
      imageUrl: imgPath ? (urls[imgPath] ?? null) : null,
    };
  });

  const packedRaw = raw.packed_items && typeof raw.packed_items === 'object' && !Array.isArray(raw.packed_items) ? (raw.packed_items as Record<string, unknown>) : {};
  const packedItems: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(packedRaw)) {
    if (v === true) packedItems[k] = true;
  }

  return {
    passId: String(raw.pass_id ?? ''),
    passNumber: String(raw.pass_number ?? ''),
    gateToken: String(raw.gate_token ?? ''),
    status: String(raw.status ?? 'READY_FOR_PACKING') as DespatchPassStatus,
    docNumber: String(raw.doc_number ?? 'PI'),
    customerLabel: String(raw.customer_label ?? 'Customer'),
    items,
    packedItems,
    vehicleNumber: typeof raw.vehicle_number === 'string' && raw.vehicle_number ? raw.vehicle_number : null,
    driverName: typeof raw.driver_name === 'string' && raw.driver_name ? raw.driver_name : null,
    driverPhone: typeof raw.driver_phone === 'string' && raw.driver_phone ? raw.driver_phone : null,
    warehouseNote: typeof raw.warehouse_note === 'string' && raw.warehouse_note ? raw.warehouse_note : null,
    issuedAt: typeof raw.issued_at === 'string' && raw.issued_at ? raw.issued_at : null,
    exitedAt: typeof raw.exited_at === 'string' && raw.exited_at ? raw.exited_at : null,
    createdAt: String(raw.created_at ?? ''),
    updatedAt: String(raw.updated_at ?? ''),
  };
}

async function hydratePasses(rawList: RawRow[]): Promise<DespatchPass[]> {
  const paths: string[] = [];
  for (const raw of rawList) {
    const items = Array.isArray(raw.items) ? (raw.items as RawRow[]) : [];
    for (const it of items) {
      if (typeof it.image_path === 'string' && it.image_path) paths.push(it.image_path);
    }
  }
  const urls = paths.length ? await signImagePaths(paths).catch(() => ({} as Record<string, string>)) : {};
  return assertPriceFree(
    rawList.map((raw) => mapRawPass(raw, urls)),
    'despatchPasses',
  );
}

export async function listWarehouseDespatches(): Promise<DespatchPass[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_warehouse_despatches');
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? (data as RawRow[]) : [];
  return hydratePasses(rows);
}

export async function updateWarehouseDespatch(params: {
  passId: string;
  packedItems?: Record<string, boolean>;
  vehicleNumber?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  warehouseNote?: string | null;
  issuePass?: boolean;
}): Promise<DespatchPass> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('update_warehouse_despatch', {
    p_pass_id: params.passId,
    p_packed_items: params.packedItems ?? null,
    p_vehicle_number: params.vehicleNumber ?? null,
    p_driver_name: params.driverName ?? null,
    p_driver_phone: params.driverPhone ?? null,
    p_warehouse_note: params.warehouseNote ?? null,
    p_issue_pass: Boolean(params.issuePass),
  });
  if (error || !data) throw new Error(error?.message ?? 'Could not save despatch changes.');
  const [hydrated] = await hydratePasses([data as RawRow]);
  return hydrated;
}

export async function lookupGatePassByToken(rawQrOrToken: string): Promise<DespatchPass | null> {
  const token = parseGatePassQr(rawQrOrToken);
  if (!token) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('lookup_gate_pass_by_token', { p_token: token });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const [hydrated] = await hydratePasses([data as RawRow]);
  return hydrated;
}

function istTodayStartIso(): string {
  const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return new Date(`${istDay}T00:00:00+05:30`).toISOString();
}

export async function listGateVehicleLogs(opts: { todayOnly?: boolean; limit?: number } = {}): Promise<GateVehicleLogEntry[]> {
  const supabase = await createClient();
  let query = supabase
    .from('gate_vehicle_logs')
    .select('id, direction, vehicle_number, plate_photo_path, despatch_pass_id, driver_name, purpose, notes, logged_by, logged_at')
    .order('logged_at', { ascending: false })
    .limit(opts.limit ?? 80);

  if (opts.todayOnly) {
    query = query.gte('logged_at', istTodayStartIso());
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as RawRow[];
  if (!rows.length) return [];

  const passIds = [...new Set(rows.map((r) => r.despatch_pass_id as string | null).filter((x): x is string => Boolean(x)))];
  const personIds = [...new Set(rows.map((r) => r.logged_by as string | null).filter((x): x is string => Boolean(x)))];
  const photoPaths = rows.map((r) => String(r.plate_photo_path ?? '')).filter(Boolean);

  // despatch_passes has service_role-only table grants; select ONLY non-priced identifiers (pass_number, order doc_number).
  const admin = createAdminClient();
  const [{ data: passRows }, { data: profileRows }, photoUrls] = await Promise.all([
    passIds.length
      ? admin.from('despatch_passes').select('id, pass_number, order:orders_quotes(doc_number)').in('id', passIds)
      : Promise.resolve({ data: [] as RawRow[] }),
    personIds.length ? supabase.from('profiles').select('id, full_name').in('id', personIds) : Promise.resolve({ data: [] as RawRow[] }),
    photoPaths.length ? signPrivatePaths('gate-photos', photoPaths, 15 * 60).catch(() => ({} as Record<string, string>)) : Promise.resolve({} as Record<string, string>),
  ]);

  const passMap = new Map(
    ((passRows ?? []) as RawRow[]).map((p) => {
      const ord = p.order && typeof p.order === 'object' ? (p.order as RawRow) : null;
      return [
        String(p.id),
        {
          passNumber: String(p.pass_number ?? ''),
          docNumber: ord && typeof ord.doc_number === 'string' ? ord.doc_number : null,
        },
      ];
    }),
  );
  const personMap = new Map(((profileRows ?? []) as RawRow[]).map((p) => [String(p.id), String(p.full_name ?? '')]));

  return assertPriceFree(
    rows.map((r): GateVehicleLogEntry => {
      const pid = typeof r.despatch_pass_id === 'string' ? r.despatch_pass_id : null;
      const passInfo = pid ? passMap.get(pid) : undefined;
      const path = String(r.plate_photo_path ?? '');
      const uid = typeof r.logged_by === 'string' ? r.logged_by : null;
      return {
        id: String(r.id),
        direction: String(r.direction) as GateDirection,
        vehicleNumber: String(r.vehicle_number ?? ''),
        platePhotoPath: path,
        platePhotoUrl: photoUrls[path] ?? null,
        despatchPassId: pid,
        passNumber: passInfo?.passNumber ?? null,
        docNumber: passInfo?.docNumber ?? null,
        driverName: typeof r.driver_name === 'string' && r.driver_name ? r.driver_name : null,
        purpose: typeof r.purpose === 'string' && r.purpose ? r.purpose : null,
        notes: typeof r.notes === 'string' && r.notes ? r.notes : null,
        loggedByName: uid ? (personMap.get(uid) ?? null) : null,
        loggedAt: String(r.logged_at ?? ''),
      };
    }),
    'gateVehicleLogs',
  );
}
