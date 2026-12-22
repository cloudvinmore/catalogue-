// Browser-side helper for the order JSON routes. Every call sends JSON; the server decides every figure.
import { OFFLINE_ERROR } from '@/lib/net-action';

export type ApiResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string };

export async function callApi<T = Record<string, unknown>>(url: string, method: 'POST' | 'PATCH', body: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
    if (!res.ok || data.ok === false) return { ok: false, error: data.error ?? 'Unable to complete the request. Please try again.' };
    return { ok: true, data };
  } catch {
    return { ok: false, error: OFFLINE_ERROR };
  }
}

export const patchOrder = <T = Record<string, unknown>>(id: string, body: Record<string, unknown>) => callApi<T>(`/api/orders/${id}`, 'PATCH', body);
