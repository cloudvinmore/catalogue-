import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import type { StockAnswer, StockCheck, StockStatus } from '@/lib/stock-checks-shared';

/*
 * "Ask Warehouse" stock pings (migration 026). Every caller authorizes first; the database decides again, and the table has
 * no direct access at all. Everything returned passes assertPriceFree: these cards are read by Warehouse.
 */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export class StockCheckError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** The functions raise sentences written for staff; anything else stays generic. */
function rpcFail(error: { code?: string; message: string }): StockCheckError {
  const sentence = `${error.message.replace(/\.$/, '')}.`;
  if (error.code === 'P0001') return new StockCheckError(sentence, 409);
  if (error.code === 'P0002') return new StockCheckError(sentence, 404);
  if (error.code === '42501') return new StockCheckError(sentence, 403);
  console.error('[stock-checks]', error.code, error.message);
  return new StockCheckError('The server could not save or read stock pings. Try again.', 500);
}

async function toChecks(rows: Row[]): Promise<StockCheck[]> {
  const urls = await signImagePaths(rows.map((r) => r.imagePath as string | null).filter((p): p is string => !!p));
  const checks = rows.map((r): StockCheck => ({
    id: r.id as string,
    productId: r.productId as string,
    variantId: (r.variantId as string | null) ?? null,
    productName: r.productName as string,
    colorName: (r.colorName as string | null) ?? null,
    sku: r.sku as string,
    requestedQty: Number(r.requestedQty),
    customerLabel: (r.customerLabel as string | null) ?? null,
    salesNote: (r.salesNote as string | null) ?? null,
    status: r.status as StockStatus,
    availableQty: r.availableQty == null ? null : Number(r.availableQty),
    warehouseNote: (r.warehouseNote as string | null) ?? null,
    createdAt: r.createdAt as string,
    respondedAt: (r.respondedAt as string | null) ?? null,
    requestedByName: (r.requestedByName as string | null) ?? null,
    requestedByCode: (r.requestedByCode as string | null) ?? null,
    respondedByName: (r.respondedByName as string | null) ?? null,
    mine: Boolean(r.mine),
    imageUrl: r.imagePath ? (urls[r.imagePath as string] ?? null) : null,
  }));
  return assertPriceFree(checks, 'stockChecks');
}

const one = async (row: unknown) => (await toChecks([row as Row]))[0];

export async function requestStockCheck(input: { productId: string; variantId: string | null; qty: number; customerLabel: string | null; note: string }): Promise<StockCheck> {
  const supabase = await createClient();
  // Five arguments: public.request_stock_check(p_order) is the PI path, a different function.
  const { data, error } = await supabase.rpc('request_stock_check', {
    p_product_id: input.productId,
    p_variant_id: input.variantId,
    p_qty: input.qty,
    p_customer_label: input.customerLabel,
    p_note: input.note || null,
  });
  if (error) throw rpcFail(error);
  return one(data);
}

/** The last 48 hours this person may see: waiting first. */
export async function listStockChecks(): Promise<StockCheck[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_stock_checks');
  if (error) throw rpcFail(error);
  return toChecks((data ?? []) as Row[]);
}

export async function getStockCheck(id: string): Promise<StockCheck> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_stock_check', { p_id: id });
  if (error) throw rpcFail(error);
  return one(data);
}

export async function respondStockCheck(input: { id: string; status: StockAnswer; availableQty: number | null; note: string }): Promise<StockCheck> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('respond_stock_check', {
    p_id: input.id,
    p_status: input.status,
    p_available_qty: input.availableQty,
    p_note: input.note || null,
  });
  if (error) throw rpcFail(error);
  return one(data);
}
