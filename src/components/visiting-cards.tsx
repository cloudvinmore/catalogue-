'use client';

import { useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import { discardCardUploads } from '@/app/(internal)/customers/actions';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';

export type Card = { path: string; preview: string; kb: number };

/** Front and back of a visiting card: compressed in the browser, uploaded into the staff member's own folder. */
export function useVisitingCards(userId: string, onError: (message: string | null) => void) {
  const [front, setFront] = useState<Card | null>(null);
  const [back, setBack] = useState<Card | null>(null);
  const [busy, setBusy] = useState<'front' | 'back' | null>(null);
  const [phase, setPhase] = useState<'preparing' | 'uploading'>('preparing');

  async function add(side: 'front' | 'back', file: File | undefined) {
    if (!file) return;
    setBusy(side);
    setPhase('preparing');
    onError(null);
    try {
      const blob = await compressToWebp(file);
      setPhase('uploading');
      const path = `cards/${userId}/${crypto.randomUUID()}-${side}.webp`;
      const { error } = await getBrowserClient().storage.from('visiting-cards').upload(path, blob, { contentType: 'image/webp', upsert: false });
      if (error) throw error;
      const card = { path, preview: URL.createObjectURL(blob), kb: Math.round(blob.size / 1024) };
      if (side === 'front') setFront(card);
      else setBack(card);
    } catch (e) {
      void e;
      onError(
        navigator.onLine
          ? `The ${side} of the card did not upload: the server did not accept it. Tap the ${side} slot to try again.`
          : `The ${side} of the card did not upload because the connection dropped. Reconnect, then tap the ${side} slot again.`,
      );
    } finally {
      setBusy(null);
    }
  }

  function remove(side: 'front' | 'back') {
    const card = side === 'front' ? front : back;
    if (!card) return;
    if (side === 'front') setFront(null);
    else setBack(null);
    void discardCardUploads([card.path]);
  }

  return { front, back, busy, phase, add, remove };
}

export function VisitingCardFields({ cards }: { cards: ReturnType<typeof useVisitingCards> }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] font-semibold text-ink-2">Visiting card</p>
      <p className="-mt-1 text-xs text-muted">Take a photo of each side. You type the details yourself.</p>
      <div className="grid grid-cols-2 gap-3">
        <CardSlot label="Front" card={cards.front} busy={cards.busy === 'front'} phase={cards.phase} onPick={(f) => void cards.add('front', f)} onRemove={() => cards.remove('front')} />
        <CardSlot label="Back" card={cards.back} busy={cards.busy === 'back'} phase={cards.phase} onPick={(f) => void cards.add('back', f)} onRemove={() => cards.remove('back')} />
      </div>
    </div>
  );
}

function CardSlot({ label, card, busy, phase, onPick, onRemove }: { label: string; card: Card | null; busy: boolean; phase: 'preparing' | 'uploading'; onPick: (f: File | undefined) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const slow = useSlowStatus(busy);
  return (
    <div className="flex flex-col gap-2">
      <div className={cn('relative aspect-[3/2] overflow-hidden rounded-card border transition-colors', card ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-tint/30 hover:border-primary/50 hover:bg-tint/50')}>
        {card ? (
          <>
            <img src={card.preview} alt={`${label} of the visiting card`} className="size-full object-cover" />
            <button type="button" aria-label={`Remove ${label.toLowerCase()} photo`} onClick={onRemove} className="absolute top-2 right-2 flex size-11 items-center justify-center rounded-full bg-scrim/70 text-on-scrim backdrop-blur-sm transition-colors hover:bg-scrim/85">
              <X className="size-3.5" />
            </button>
            <span className="absolute bottom-2 left-2 rounded-full bg-scrim/70 px-2.5 py-0.5 text-[11px] font-medium text-on-scrim tabular-nums backdrop-blur-sm">{card.kb} KB</span>
          </>
        ) : (
          <button type="button" onClick={() => input.current?.click()} disabled={busy} className="flex size-full flex-col items-center justify-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink">
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Camera className="size-5" strokeWidth={1.6} />}
            <span role={busy ? 'status' : undefined} className="px-2 text-center">
              {busy ? (phase === 'preparing' ? 'Preparing photo…' : 'Uploading…') : `${label} of card`}
              {busy && slow ? <span className="mt-0.5 block text-[11px] font-normal">{SLOW_NOTE}</span> : null}
            </span>
          </button>
        )}
      </div>
      {!card ? (
        <button type="button" onClick={() => input.current?.click()} className="inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline">
          <ImagePlus className="size-3.5" aria-hidden /> Take photo or choose file
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={`${label} of the visiting card`}
        onChange={(e) => {
          onPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
