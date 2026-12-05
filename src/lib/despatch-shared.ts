// Shared price-free types and helpers for Warehouse Despatch (/despatch) and Security Gate (/gate).
// NEVER add pricing, discounts, GST, payment amounts, or customer mobile/GSTIN fields here.

export type DespatchPassStatus = 'READY_FOR_PACKING' | 'PACKING' | 'LOADED_GATE_PASS_ISSUED' | 'EXITED_GATE';

export const DESPATCH_STATUS_LABEL: Record<DespatchPassStatus, string> = {
  READY_FOR_PACKING: 'Ready to load',
  PACKING: 'Packing',
  LOADED_GATE_PASS_ISSUED: 'Gate pass issued',
  EXITED_GATE: 'Exited gate',
};

export type DespatchPassItem = {
  itemId: string;
  productName: string;
  colorName: string | null;
  sku: string;
  qty: number;
  imagePath: string | null;
  imageUrl: string | null;
};

export type DespatchPass = {
  passId: string;
  passNumber: string;
  gateToken: string;
  status: DespatchPassStatus;
  docNumber: string;
  customerLabel: string;
  items: DespatchPassItem[];
  packedItems: Record<string, boolean>;
  vehicleNumber: string | null;
  driverName: string | null;
  driverPhone: string | null;
  warehouseNote: string | null;
  issuedAt: string | null;
  exitedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type GateDirection = 'IN' | 'OUT';

export type GateVehicleLogEntry = {
  id: string;
  direction: GateDirection;
  vehicleNumber: string;
  platePhotoPath: string;
  platePhotoUrl: string | null;
  despatchPassId: string | null;
  passNumber: string | null;
  docNumber: string | null;
  driverName: string | null;
  purpose: string | null;
  notes: string | null;
  loggedByName: string | null;
  loggedAt: string;
};

export const GATE_PASS_PREFIX = 'INDFURN-GP:';

export function formatGatePassQr(gateToken: string): string {
  return `${GATE_PASS_PREFIX}${gateToken.trim().toLowerCase()}`;
}

/**
 * Accepts `INDFURN-GP:<hex>` or a raw 32–64 hex gate token. Rejects product QRs, URLs, UPI, and arbitrary text.
 */
export function parseGatePassQr(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 160) return null;
  const prefixed = /^indfurn-gp:([0-9a-f]{16,64})$/i.exec(value);
  if (prefixed) return prefixed[1].toLowerCase();
  if (/^[0-9a-f]{32,64}$/i.test(value)) return value.toLowerCase();
  return null;
}

export function normalizeVehicleNumber(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9 -]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}
