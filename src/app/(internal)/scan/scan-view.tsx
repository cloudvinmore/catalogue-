'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CameraOff, ImageOff, Keyboard, SearchX } from 'lucide-react';
import { QrScanner, type ErrorKind } from '@/components/qr-scanner';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { Button } from '@/components/ui/button';
import { ClosestMatchesNote } from '@/components/closest-matches-note';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { formatBrandLabel, type SearchHit } from '@/lib/catalogue-shared';
import { fetchJson } from '@/lib/net';
import { parseExpoWhatsappQr, parsePickupQr, parseProductQr } from '@/lib/qr/payload';
import { tidySearch } from '@/lib/search-normalize';

/** A typed SKU-like code (letters / digits / hyphens, one word). */
const looksLikeSku = (v: string) => /^[A-Z0-9]+(-[A-Z0-9]+)+$/i.test(v);

/**
 * When the camera cannot run (permission off, plain-http network link, no camera) a typed lookup opens straight away:
 * product code or name, through the same price-free search the top bar uses (no prices, any role with the catalogue).
 */
export function ScanView({
  searchUrl = '/api/search',
  base = '',
  pickup: canPickup = true,
}: {
  /** The dealer app passes its own lookup and '/dealer', so a scan never leaves that app. */
  searchUrl?: string;
  base?: string;
  /** False for anyone who does not handle return pickups: a pickup QR is then just an unknown code. */
  pickup?: boolean;
} = {}) {
  const router = useRouter();
  const [rejected, setRejected] = useState(false); // last scan was not an INDFURN code: camera off, notice shown
  const [camera, setCamera] = useState<'starting' | 'scanning' | ErrorKind>('starting');
  const cameraDown = camera !== 'starting' && camera !== 'scanning';

  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [closest, setClosest] = useState(false);
  const [searched, setSearched] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const term = tidySearch(q);
  const skuHref = (sku: string) => `${base}/p/${encodeURIComponent(sku)}`;

  /** Our sticker host plus the one this page is served from (LAN IP, tunnel). Any other website is not ours. */
  const parse = (text: string) => parseProductQr(text, typeof window === 'undefined' ? [] : [window.location.host]);

  function onScanned(text: string) {
    // A return-pickup QR belongs to the staff app only (the dealer app never routes to /pickup).
    const pickup = base === '' && canPickup ? parsePickupQr(text, typeof window === 'undefined' ? [] : [window.location.host]) : null;
    if (pickup) return router.push(`/pickup/${pickup}`);
    // An expo tent card (visitor WhatsApp link) also opens the product here; staff app only, the dealer scanner never reads it.
    const expo = base === '' ? parseExpoWhatsappQr(text) : null;
    if (expo) return router.push(skuHref(expo));
    const sku = parse(text);
    // Unknown code (UPI, website, Wi-Fi, free text): never search for it or copy it into the box; stop the camera and say so.
    if (!sku) return setRejected(true);
    router.push(skuHref(sku));
  }

  // When the camera fails, put the cursor in the typed lookup so the job carries on in seconds. Not on touch: the keyboard
  // would cover "Retry camera".
  useEffect(() => {
    if (cameraDown && window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus({ preventScroll: true });
  }, [cameraDown]);

  useEffect(() => {
    if (term.length < 2) {
      setHits([]);
      setSearched('');
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetchJson(`${searchUrl}?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error();
        const body = (await res.json()) as { hits: SearchHit[]; closest?: boolean };
        setHits(body.hits);
        setClosest(Boolean(body.closest));
        setSearched(term);
        setFailed(false);
      } catch {
        if (!ctrl.signal.aborted) setFailed(true);
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, retry, searchUrl]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!term) return;
    const parsed = parse(term);
    // A whole code typed in: open it directly. A name: open the single match, else let the list below do the work.
    if (parsed && looksLikeSku(parsed)) return router.push(skuHref(parsed));
    // A closest spelling is a suggestion: it is opened by a tap on it, never by Enter.
    if (hits.length === 1 && !closest) router.push(hits[0].matchedVariant ? skuHref(hits[0].matchedVariant) : `${base}/products/${hits[0].id}`);
  }

  return (
    <>
      {rejected ? (
        <QrRejectNotice
          title="QR code not recognised"
          onScanAgain={() => {
            setCamera('starting');
            setRejected(false);
          }}
        >
          Scan an INDFURN product sticker, or search below.
        </QrRejectNotice>
      ) : (
        <QrScanner onResult={onScanned} continuous onCameraState={setCamera} fallbackTitle="Can’t scan?" />
      )}

      <section aria-labelledby="scan-manual-h" className={cameraDown ? 'flex flex-col gap-3 rounded-card border border-line bg-surface p-4' : 'flex flex-col gap-3'}>
        {cameraDown ? (
          <div className="flex items-start gap-3">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tint text-muted">
              <CameraOff className="size-5" />
            </span>
            <div>
              <h2 id="scan-manual-h" className="text-[15px] font-semibold text-ink">
                Find the product by code or name
              </h2>
              <p className="text-[13px] text-muted">Enter the code printed below the sticker, or the product name.</p>
            </div>
          </div>
        ) : (
          <h2 id="scan-manual-h" className="text-[15px] font-semibold text-ink">
            Or type it
          </h2>
        )}
        <form className="flex gap-2" onSubmit={submit} role="search">
          <div className="relative min-w-0 flex-1">
            <Keyboard className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Product code or name"
              aria-label="Product code or name"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="go"
              className="pl-10"
            />
          </div>
          <Button type="submit" variant="outline">
            Find
          </Button>
        </form>

        {term.length >= 2 ? (
          <div data-keep-mark className="overflow-hidden rounded-card border border-line bg-surface" aria-live="polite">
            {busy && !hits.length ? (
              <SkeletonRows count={3} label="Finding products" />
            ) : failed ? (
              <ErrorNotice title="Search is unavailable" onRetry={() => setRetry((n) => n + 1)} className="rounded-none border-0">
                Check your connection and try again.
              </ErrorNotice>
            ) : searched === term && !hits.length ? (
              <EmptyState compact icon={<SearchX />} title={`No products match “${term}”.`}>
                Check the code under the sticker (letters, numbers and hyphens), or try a word from the name.
              </EmptyState>
            ) : (
              <>
              {closest && searched === term ? <ClosestMatchesNote term={term} className="border-b border-line px-4 py-2.5" /> : null}
              <ul className="divide-y divide-line">
                {hits.map((h) => (
                  <li key={h.id}>
                    <Link
                      href={h.matchedVariant ? skuHref(h.matchedVariant) : `${base}/products/${h.id}`}
                      className="flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-tint/50"
                    >
                      <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-panel bg-tint">
                        {h.thumbUrl ? <img src={h.thumbUrl} alt="" className="size-full object-cover" /> : <ImageOff className="size-4 text-muted" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm leading-snug font-semibold break-words text-ink">{h.name}</span>
                        <span className="block text-xs text-muted tabular-nums">
                          {h.matchedVariant ?? h.sku_code} · {formatBrandLabel(h.brand)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              </>
            )}
          </div>
        ) : null}
      </section>
    </>
  );
}
