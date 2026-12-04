'use client';

/**
 * Reads a local video in the browser (no upload, no network): its natural size, its length and a WebP poster taken at 0.5 s
 * (or the middle of a shorter clip), scaled to at most `maxWidth`. Uses a blob: URL, which the CSP allows for media and images.
 */
export async function readVideo(file: Blob, maxWidth = 1600): Promise<{ w: number; h: number; duration: number; poster: Blob }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await waitFor(video, 'loadedmetadata');
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) throw new Error('no-size');
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    video.currentTime = Math.min(0.5, duration > 0 ? duration / 2 : 0.5);
    await waitFor(video, 'seeked');

    const scale = Math.min(1, maxWidth / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no-canvas');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const poster = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no-poster'))), 'image/webp', 0.78));
    return { w, h, duration, poster };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function waitFor(video: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', ms = 15_000) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => done(new Error('timeout')), ms);
    const ok = () => done();
    const fail = () => done(new Error('decode'));
    function done(err?: Error) {
      clearTimeout(t);
      video.removeEventListener(event, ok);
      video.removeEventListener('error', fail);
      if (err) reject(err);
      else resolve();
    }
    video.addEventListener(event, ok, { once: true });
    video.addEventListener('error', fail, { once: true });
  });
}
