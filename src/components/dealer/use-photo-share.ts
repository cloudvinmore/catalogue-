'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { logEnquiry, type EnquirySender } from '@/components/dealer/enquiry-send';
import type { EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { canShareFiles } from '@/lib/dealer/share-files';
import { whatsappLink } from '@/lib/money';

const noSubscribe = () => () => {};

type Ready = { key: string; files: File[]; text: string; phone: string };

type Options<T> = {
  /** Names what would be sent (products, colours, quantities): a change drops anything already prepared. */
  key: string;
  /** Names the photos alone, so a quantity step does not fetch them again. Empty: nothing to fetch. */
  photoKey: string;
  lines: () => EnquiryLine[];
  sender: EnquirySender;
  loadPhotos: () => Promise<T>;
  /** Makes the files to share out of the fetched photos, at the tap. */
  toFiles: (photos: T) => File[] | Promise<File[]>;
};

/**
 * "Share photo": log the enquiry, then hand the photos and the text to the phone's share sheet. Photos are fetched as soon as
 * the screen shows them, because a browser only opens the sheet shortly after a tap. Where the wait was still too long, the
 * button becomes "Share now" and the second tap sends what is ready, without logging again.
 */
export function usePhotoShare<T>({ key, photoKey, lines, sender, loadPhotos, toFiles }: Options<T>) {
  const supported = useSyncExternalStore(noSubscribe, () => canShareFiles(), () => false);
  const photos = useRef<{ key: string; promise: Promise<T> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [sent, setSent] = useState<Ready | null>(null);

  const fetchPhotos = () => {
    if (photos.current?.key !== photoKey) {
      const promise = loadPhotos();
      photos.current = { key: photoKey, promise };
      // A failed fetch is tried again on the next tap.
      promise.catch(() => {
        if (photos.current?.promise === promise) photos.current = null;
      });
    }
    return photos.current.promise;
  };

  useEffect(() => {
    if (supported && photoKey) fetchPhotos().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection fetches
  }, [supported, photoKey]);

  const open = async (r: Ready) => {
    try {
      await navigator.share({ files: r.files, text: r.text });
      setReady(null);
      setBlocked(false);
      setSent(r);
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      if (name === 'AbortError') return; // the sheet was closed: the next tap shares the same thing
      if (name === 'NotAllowedError') setBlocked(true);
      else {
        setError('This phone could not share the photo. Send the text instead.');
        setSent(r);
      }
    }
  };

  const share = async () => {
    setError(null);
    setSent(null);
    setBusy(true);
    try {
      if (ready?.key === key) {
        await open(ready);
        return;
      }
      setReady(null);
      setBlocked(false);
      const logged = await logEnquiry(lines(), sender);
      if (!logged.ok) {
        setError(logged.error);
        return;
      }
      let loaded: File[];
      try {
        loaded = await toFiles(await fetchPhotos());
      } catch {
        setError('Could not load the photo. Refresh the page and try again.');
        return;
      }
      const next: Ready = { key, files: loaded, text: logged.text, phone: logged.phone };
      setReady(next);
      await open(next);
    } catch {
      setError('Could not send that. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return {
    supported,
    busy,
    error,
    share,
    /** The browser wants a fresh tap before it opens the sheet. */
    needsTap: blocked && ready?.key === key,
    /** Some apps keep the photo and drop the text: a direct chat link that carries it. */
    textLink: sent?.key === key ? whatsappLink(sent.phone, sent.text) : null,
  };
}
