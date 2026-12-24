import { ImageOff } from 'lucide-react';
import { CollapsibleCard } from '@/components/complaints/collapsible-card';
import { PhotoGallery } from '@/components/complaints/photo-gallery';
import { VoicePlayer } from '@/components/voice-recorder';

export type StoredFile = { path: string; url: string };

/** What the dealer reported: the product, their words, the voice note and the photos. Shared by both detail pages. */
export function ComplaintDetails({
  title,
  item,
  itemNote,
  thumbUrl,
  description,
  voice,
  photos,
  summary,
}: {
  title: string;
  item: string | null;
  itemNote?: string | null;
  thumbUrl: string | null;
  description: string | null;
  voice: StoredFile | null;
  photos: StoredFile[];
  /** Staff page: summary lines that stay visible while the card is folded on a phone. */
  summary?: React.ReactNode;
}) {
  const body = (
    <>
      <div className="flex items-center gap-3.5">
        <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
          {thumbUrl ? (
            <img src={thumbUrl} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
          ) : (
            <ImageOff className="size-5" aria-hidden />
          )}
        </span>
        <p className="min-w-0">
          <span className="block text-[15px] font-semibold break-words">{item ?? 'No product chosen'}</span>
          {itemNote ? <span className="block text-xs break-words text-muted">{itemNote}</span> : null}
        </p>
      </div>
      {description ? <p className="border-t border-line pt-4 text-[15px] leading-relaxed break-words whitespace-pre-line">{description}</p> : null}
      {voice ? <VoicePlayer key={voice.path} src={voice.url} /> : null}
      {photos.length ? <PhotoGallery key={photos.map((p) => p.path).join('|')} urls={photos.map((p) => p.url)} alt="complaint photo" /> : null}
    </>
  );
  if (summary) {
    return (
      <CollapsibleCard title={title} summary={summary}>
        {body}
      </CollapsibleCard>
    );
  }
  return (
    <section aria-labelledby="cmp-details" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <h2 id="cmp-details" className="text-xl font-bold tracking-[-0.02em]">
        {title}
      </h2>
      {body}
    </section>
  );
}
