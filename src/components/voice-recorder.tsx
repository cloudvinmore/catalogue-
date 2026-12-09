'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Mic, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bareMime, pickVoiceMime, VOICE_BITS_PER_SECOND, VOICE_MAX_BYTES, VOICE_MAX_SECONDS, voiceExtension } from '@/lib/audio/mime';

export type VoiceNote = { blob: Blob; mime: 'audio/mp4' | 'audio/webm' };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Records a short voice note (iOS needs a tap to start). Stops itself at 90 seconds and refuses anything over 1 MB.
 * The note is kept in memory until the parent uploads it; playback is always followed by a download link, because a
 * WebM note from Android may not play on an older iPhone.
 */
export function VoiceRecorder({ value, onChange, disabled }: { value: VoiceNote | null; onChange: (note: VoiceNote | null) => void; disabled?: boolean }) {
  const [supported, setSupported] = useState(true);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | null>(null);
  const chunks = useRef<Blob[]>([]);

  useEffect(() => setSupported(Boolean(pickVoiceMime()) && Boolean(navigator.mediaDevices?.getUserMedia)), []);

  useEffect(() => {
    if (!value) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(value.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [value]);

  const release = useCallback(() => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);
  useEffect(() => release, [release]);

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  async function start() {
    setError(null);
    const mime = pickVoiceMime();
    if (!mime) return setSupported(false);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const rec = new MediaRecorder(media, { mimeType: mime, audioBitsPerSecond: VOICE_BITS_PER_SECOND });
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        release();
        setRecording(false);
        const bare = bareMime(rec.mimeType || mime);
        const blob = new Blob(chunks.current, { type: bare ?? mime });
        if (!bare || blob.size === 0) return setError('That recording could not be saved. Try again.');
        if (blob.size > VOICE_MAX_BYTES) return setError('That voice note is too large. Record a shorter one.');
        onChange({ blob, mime: bare });
      };
      recorder.current = rec;
      rec.start();
      setSeconds(0);
      setRecording(true);
      timer.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= VOICE_MAX_SECONDS) stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      release();
      setError('The microphone is blocked. Allow it for this app in your browser settings, or type the problem instead.');
    }
  }

  if (!supported) {
    return <p className="text-sm text-muted">This browser cannot record voice notes. Type the problem instead.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {recording ? (
        <div className="flex items-center gap-3">
          <Button type="button" variant="destructive" size="lg" onClick={stop}>
            <Square aria-hidden /> Stop
          </Button>
          <p role="timer" aria-label="Recording time" className="text-sm font-semibold tabular-nums">
            {clock(seconds)} <span className="font-normal text-muted">of {clock(VOICE_MAX_SECONDS)}</span>
          </p>
        </div>
      ) : value && url ? (
        <div className="flex flex-col gap-2">
          <audio controls preload="metadata" src={url} className="w-full" />
          <div className="flex flex-wrap gap-2">
            <a href={url} download={`voice-note.${voiceExtension(value.mime)}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary">
              <Download className="size-4" aria-hidden /> Download voice note
            </a>
            <Button type="button" variant="ghost" onClick={() => onChange(null)} disabled={disabled}>
              <Trash2 aria-hidden /> Remove
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" size="lg" onClick={start} disabled={disabled}>
            <Mic aria-hidden /> Record a voice note
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Playback of a saved note on a signed URL, with the mandatory download fallback. */
export function VoicePlayer({ src }: { src: string }) {
  return (
    <div className="flex flex-col gap-2">
      <audio controls preload="metadata" src={src} className="w-full" />
      <a href={src} download className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary">
        <Download className="size-4" aria-hidden /> Download voice note
      </a>
    </div>
  );
}
