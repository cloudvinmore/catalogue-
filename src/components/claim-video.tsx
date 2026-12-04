import { cn } from '@/lib/utils';

/**
 * A claim's short clip from a signed URL (private bucket). Only the metadata loads until someone presses play. iPhone clips
 * (.mov, often HEVC) do not play in every desktop browser, so the file can also be opened directly.
 */
export function ClaimVideo({ src, className }: { src: string; className?: string }) {
  return (
    <figure className={cn('flex max-w-md flex-col gap-1', className)}>
      <video src={src} controls playsInline preload="metadata" aria-label="Claim video" className="max-h-72 w-full rounded-card border border-line bg-paper" />
      <figcaption>
        <a href={src} target="_blank" rel="noreferrer" className="text-xs text-muted underline-offset-4 hover:text-ink hover:underline">
          Open the video file
        </a>
      </figcaption>
    </figure>
  );
}
