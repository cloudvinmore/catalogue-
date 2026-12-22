// Browser side of the price-free Lookbook PDF, shared by the builder and the Close session sheet.

export type LookbookPdf = { blob: Blob; file: File; filename: string };

export async function fetchLookbookPdf(input: { productIds: string[]; customerName?: string; customerLocation?: string; note?: string }, endpoint = '/api/docs/lookbook-pdf'): Promise<LookbookPdf> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'Unable to prepare the lookbook PDF. Please try again.');
  }
  const blob = await res.blob();
  const filename = /filename="([^"]+)"/i.exec(res.headers.get('content-disposition') ?? '')?.[1] || 'INDFURN-Lookbook.pdf';
  return { blob, file: new File([blob], filename, { type: 'application/pdf' }), filename };
}

/** True where the phone or tablet can hand a PDF file to WhatsApp from its own share sheet. */
export function canShareFile(file: File): boolean {
  return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [file] }));
}
