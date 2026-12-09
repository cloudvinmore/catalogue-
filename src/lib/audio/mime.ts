// Voice-note formats. Safari records MP4/AAC, Chrome on Android records WebM/Opus; no server transcoding.
export const VOICE_MAX_SECONDS = 90;
export const VOICE_BITS_PER_SECOND = 32_000;
export const VOICE_MAX_BYTES = 1024 * 1024;

const CANDIDATES = ['audio/mp4', 'audio/webm;codecs=opus'] as const;

/** First recording format this browser supports, or null (then the form offers text only). */
export function pickVoiceMime(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return null;
  return CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

/** "audio/webm;codecs=opus" -> "audio/webm". The bucket accepts the bare type only. */
export function bareMime(mime: string): 'audio/mp4' | 'audio/webm' | null {
  const base = mime.split(';')[0].trim().toLowerCase();
  return base === 'audio/mp4' || base === 'audio/webm' ? base : null;
}

export const voiceExtension = (bare: 'audio/mp4' | 'audio/webm') => (bare === 'audio/mp4' ? 'm4a' : 'webm');
