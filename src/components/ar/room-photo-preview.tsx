'use client';

import { useState } from 'react';
import { Check, Download, RotateCcw, Share2 } from 'lucide-react';
import {
  canShareRoomPhoto,
  downloadRoomPhoto,
  shareRoomPhoto,
  type CapturedRoomPhoto,
} from '@/lib/ar/capture-room-photo';

type RoomPhotoPreviewProps = {
  photo: CapturedRoomPhoto;
  productName: string;
  onRetake: () => void;
  onDone: () => void;
};

/**
 * Compact Photo Preview Sheet displayed after tapping the Camera Shutter button.
 * Supports iOS Safari Save Image / WhatsApp via Web Share API + 1-tap direct download for Android Chrome and desktop.
 */
export function RoomPhotoPreview({ photo, productName, onRetake, onDone }: RoomPhotoPreviewProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shareSupported = canShareRoomPhoto(photo.file);

  async function handleSaveToGallery() {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      if (shareSupported) {
        const result = await shareRoomPhoto(photo.file, `${productName} in room`);
        if (result === 'shared') {
          setStatus('Saved or shared.');
        } else if (result === 'unsupported') {
          downloadRoomPhoto(photo.url, photo.filename);
          setStatus('Photo saved to Downloads.');
        }
      } else {
        downloadRoomPhoto(photo.url, photo.filename);
        setStatus('Photo saved to Downloads.');
      }
    } catch {
      downloadRoomPhoto(photo.url, photo.filename);
      setStatus('Photo saved to Downloads.');
    } finally {
      setBusy(false);
    }
  }

  function handleDownload() {
    downloadRoomPhoto(photo.url, photo.filename);
    setStatus('Photo saved to Downloads.');
  }

  return (
    <div
      role="dialog"
      aria-label="Photo preview"
      onPointerDown={(e) => e.stopPropagation()}
      className="fade-in pointer-events-auto absolute inset-0 z-50 flex flex-col bg-scrim/96 text-on-scrim"
    >
      {/* Top bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3">
        <button
          type="button"
          onClick={onRetake}
          className="glass-scrim press-sm inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
        >
          <RotateCcw className="size-4" aria-hidden />
          Retake
        </button>
        <button
          type="button"
          onClick={onDone}
          className="glass-scrim press-sm inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
        >
          <Check className="size-4" aria-hidden />
          Done
        </button>
      </div>

      {/* Captured image stage */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-2">
        <img
          src={photo.url}
          alt={`Room preview of ${productName}`}
          className="max-h-full max-w-full rounded-card object-contain ring-1 ring-on-scrim/15"
        />
      </div>

      {/* Bottom Save Actions */}
      <div className="mx-auto flex w-full max-w-md shrink-0 flex-col gap-2.5 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {status ? (
          <p role="status" className="text-center text-[13px] font-medium text-on-scrim/85">
            {status}
          </p>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveToGallery()}
          className="press-sm inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-on-scrim px-5 text-[15px] font-semibold text-scrim transition-opacity disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
        >
          {shareSupported ? <Share2 className="size-[18px]" aria-hidden /> : <Download className="size-[18px]" aria-hidden />}
          Save to gallery
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="glass-scrim press-sm inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-5 text-[14px] font-semibold text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
        >
          <Download className="size-4" aria-hidden />
          Download photo
        </button>
      </div>
    </div>
  );
}
