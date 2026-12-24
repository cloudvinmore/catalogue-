'use client';

import { useRef, useState, useTransition } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { saveDealerPhoto } from '@/app/(dealer-app)/dealer/actions';
import { ConfirmButton } from '@/components/confirm-button';
import { DealerAvatar } from '@/components/dealer/dealer-avatar';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { uploadDealerPhoto } from '@/lib/images/staff-photo';
import { warmUploadTools } from '@/lib/images/warm-upload';

/** Pick a photo and it is saved at once: compressed in the browser, uploaded with this session, then recorded. */
export function PhotoField({
  profileId,
  folder,
  name,
  src,
  logo,
  className,
  children,
}: {
  /** Left out for your own photo. */
  profileId?: string;
  folder: string;
  name: string;
  src: string | null;
  logo: string | null;
  className?: string;
  /** What sits beside the avatar (a name, a heading). */
  children: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const save = (file: File | null) =>
    start(async () => {
      setError(null);
      try {
        const path = file ? await uploadDealerPhoto(folder, file) : null;
        if (file && !path) return setError('Unable to upload this photo. Please choose another.');
        const res = await saveDealerPhoto({ profileId, path });
        if (!res.ok) setError(res.error);
      } catch {
        setError('Unable to save changes. Check your connection and try again.');
      }
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <DealerAvatar name={name} photo={src} logo={logo} className={className} />
        <div className="min-w-0 flex-1">
          {children}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="hit-44" disabled={busy} onClick={() => { warmUploadTools(); input.current?.click(); }}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />}
              {busy ? 'Saving…' : src ? 'Change photo' : 'Add photo'}
            </Button>
            {src ? (
              <ConfirmButton variant="ghost" size="sm" className="hit-44" disabled={busy} confirmLabel="Confirm removal" onConfirm={() => save(null)}>
                Remove
              </ConfirmButton>
            ) : null}
          </div>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) save(file);
        }}
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}
