'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Mic, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bareMime, pickVoiceMime, VOICE_BITS_PER_SECOND, VOICE_MAX_BYTES, VOICE_MAX_SECONDS, voiceExtension } from '@/lib/audio/mime';

export type VoiceNote = { blob: Blob; mime: 'audio/mp4' | 'audio/webm' };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** Heights (%) of the bars that pulse while recording. They show that it is listening, not the real level. */
const BARS = [30, 55, 80, 45, 95, 60, 35, 70, 100, 50, 75, 40, 90, 55, 30, 65, 85, 45, 70, 35, 60, 90, 50, 40];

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
    return <p className="rounded-field bg-tint p-3.5 text-sm text-muted">This browser cannot record voice notes. Type the problem instead.</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-field border border-line bg-paper/60 p-3">
        {recording ? (
          <div className="flex items-center gap-3">
            <Button type="button" variant="destructive" size="icon" aria-label="Stop recording" onClick={stop} autoFocus>
              <Square className="fill-current" aria-hidden />
            </Button>
            <span aria-hidden className="flex h-8 min-w-0 flex-1 items-center gap-[3px] overflow-hidden">
              {BARS.map((h, i) => (
                <span key={i} className="voice-bar w-[3px] shrink-0 rounded-full bg-danger/70" style={{ height: `${h}%`, animationDelay: `${(i % 7) * 90}ms` }} />
              ))}
            </span>
            <p role="timer" aria-label="Recording time" className="shrink-0 text-sm font-semibold tabular-nums">
              {clock(seconds)} <span className="font-normal text-muted">/ {clock(VOICE_MAX_SECONDS)}</span>
            </p>
          </div>
        ) : value && url ? (
          <div className="fade-in flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <audio controls preload="metadata" src={url} aria-label="Your voice note" className="min-w-0 flex-1" />
              <Button type="button" variant="ghost" size="icon" aria-label="Delete voice note" onClick={() => onChange(null)} disabled={disabled}>
                <Trash2 aria-hidden />
              </Button>
            </div>
            <a href={url} download={`voice-note.${voiceExtension(value.mime)}`} className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-semibold text-primary">
              <Download className="size-4" aria-hidden /> Download voice note
            </a>
          </div>
        ) : (
          <button type="button" onClick={start} disabled={disabled} className="press flex min-h-14 w-full items-center gap-3 rounded-field text-left disabled:opacity-50">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
              <Mic className="size-5" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Record a voice note</span>
              <span className="block text-xs text-muted">Up to {VOICE_MAX_SECONDS} seconds.</span>
            </span>
          </button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Playback of a saved note on a signed URL, with the mandatory download fallback. The first link is kept (key it by the file
 * path), so a background refresh does not restart a note that is playing; a link that stops working takes the newest one.
 */
export function VoicePlayer({ src }: { src: string }) {
  const [url, setUrl] = useState(src);
  return (
    <div className="flex flex-col gap-1 rounded-field border border-line bg-paper/60 p-3">
      <p className="flex items-center gap-2 text-xs font-semibold text-muted">
        <Mic className="size-3.5" aria-hidden /> Voice note
      </p>
      <audio controls preload="metadata" src={url} onError={() => setUrl(src)} aria-label="Voice note" className="w-full" />
      <a href={url} download className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-semibold text-primary">
        <Download className="size-4" aria-hidden /> Download voice note
      </a>
    </div>
  );
}
