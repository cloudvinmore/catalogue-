/*
 * Browser-side upload of a product video, assembly guide (057) or 3D model (064) to the private product-files bucket.
 * It decides the type (the browser's, else the file extension), checks an iPhone .mov and a 3D model, and uploads with progress.
 */

import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { MODEL_ANDROID_BYTES, MODEL_LIGHT_BYTES, glbProblem, usdzProblem } from '@/lib/model-file';
import { GUIDE_MAX_BYTES, MODEL_MAX_BYTES, PRODUCT_FILES_BUCKET, VIDEO_MAX_BYTES } from '@/lib/product-extras-shared';
import { getBrowserClient } from '@/lib/supabase/client';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

export type ProductFileKind = 'video' | 'guide' | 'glb' | 'usdz';

/** Folders of the bucket; the Storage rules and `save_product_extras` accept no other. */
export const FILE_FOLDER: Record<ProductFileKind, string> = { video: 'videos', guide: 'manuals', glb: '3d', usdz: '3d' };

/** `blob` carries the content type Storage is told: the upload uses the blob's own type, never the file name. */
export type PreparedFile = { blob: Blob; ext: 'mp4' | 'webm' | 'pdf' | 'glb' | 'usdz'; hint?: string; error?: undefined } | { error: string };

const HEVC_ERROR =
  'This iPhone video uses HEVC format. On iPhone, open Settings → Camera → Formats and select Most Compatible, or convert it to MP4 before uploading.';
const UNPLAYABLE_ERROR = 'This video cannot be played in a browser. Convert it to MP4 before uploading.';
const INTERRUPTED_ERROR = 'The upload was interrupted. Check your connection and try again.';

/** One decimal, rounded up, so a file just over the limit never reads as the limit itself. */
const megabytes = (bytes: number) => `${(Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)}\u00a0MB`;

function tooBig(noun: 'video' | 'PDF' | '3D model', size: number, max: number) {
  return `This ${noun} is ${megabytes(size)}. The maximum size is ${max / (1024 * 1024)}\u00a0MB.`;
}

const TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'application/pdf': 'pdf' } as const;
type Kind = (typeof TYPES)[keyof typeof TYPES];

function kindOf(file: File): Kind | null {
  const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'mov') return 'mov';
  if (file.type && file.type !== 'application/octet-stream') return TYPES[file.type as keyof typeof TYPES] ?? null;
  return ext === 'mp4' || ext === 'webm' || ext === 'pdf' ? ext : null;
}

/** Browsers rarely know .glb or .usdz (the type is empty or application/octet-stream), so the name and the first bytes decide. */
async function prepareModel(file: File, ext: 'glb' | 'usdz'): Promise<PreparedFile> {
  if (!file.name.toLowerCase().endsWith(`.${ext}`)) {
    return { error: ext === 'glb' ? 'This file type is not supported. Choose a .glb 3D model.' : 'This file type is not supported. Choose a .usdz file.' };
  }
  if (file.size > MODEL_MAX_BYTES) return { error: tooBig('3D model', file.size, MODEL_MAX_BYTES) };
  const problem = await (ext === 'glb' ? glbProblem(file) : usdzProblem(file));
  if (problem) return { error: problem };
  const blob = file.slice(0, file.size, ext === 'glb' ? 'model/gltf-binary' : 'model/vnd.usdz+zip');
  if (ext === 'glb' && file.size > MODEL_ANDROID_BYTES)
    return { blob, ext, hint: `This model is ${megabytes(file.size)}. Some Android phones cannot place models above ${MODEL_ANDROID_BYTES / (1024 * 1024)}\u00a0MB in a room, and it opens slowly on mobile data.` };
  if (file.size > MODEL_LIGHT_BYTES)
    return { blob, ext, hint: `This model is ${megabytes(file.size)}. Tip: models under ${MODEL_LIGHT_BYTES / (1024 * 1024)}\u00a0MB open much faster on mobile phones.` };
  return { blob, ext };
}

export async function prepareProductFile(file: File, wanted: ProductFileKind): Promise<PreparedFile> {
  if (wanted === 'glb' || wanted === 'usdz') return prepareModel(file, wanted);
  const kind = kindOf(file);
  if (wanted === 'guide') {
    if (kind !== 'pdf') return { error: 'This file type is not supported. Choose a PDF.' };
    if (file.size > GUIDE_MAX_BYTES) return { error: tooBig('PDF', file.size, GUIDE_MAX_BYTES) };
    return { blob: file.slice(0, file.size, 'application/pdf'), ext: 'pdf' };
  }
  if (!kind || kind === 'pdf') return { error: 'This file type is not supported. Choose an MP4, MOV or WebM video.' };
  if (file.size > VIDEO_MAX_BYTES) return { error: tooBig('video', file.size, VIDEO_MAX_BYTES) };
  if (kind === 'webm') return { blob: file.slice(0, file.size, 'video/webm'), ext: 'webm' };
  // A .mov holding H.264 is the same container family as MP4: stored and served as MP4 so it plays on Android and Chrome.
  const blob = file.slice(0, file.size, 'video/mp4');
  if (kind === 'mov') {
    const codec = await videoCodec(file);
    if (codec === 'hevc') return { error: HEVC_ERROR };
    const plays = await playsInBrowser(blob);
    // Safari may not answer before the time limit: a file known to be H.264 is accepted then.
    if (plays === false || (plays === null && codec !== 'h264')) return { error: UNPLAYABLE_ERROR };
  }
  return { blob, ext: 'mp4' };
}

/**
 * The video codec named in an MP4 / QuickTime file's sample description. Needed beside the test play: a phone or Mac that
 * can decode HEVC would pass the test, and everyone else would then get a video that does not play.
 */
async function videoCodec(file: Blob): Promise<'h264' | 'hevc' | null> {
  const ascii = new TextDecoder('latin1');
  try {
    for (let offset = 0; offset + 8 <= file.size; ) {
      const head = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
      let size = head.getUint32(0);
      let headerSize = 8;
      if (size === 1) {
        size = Number(head.getBigUint64(8));
        headerSize = 16;
      } else if (size === 0) size = file.size - offset;
      if (size < headerSize) return null;
      if (ascii.decode(new Uint8Array(head.buffer, 4, 4)) === 'moov') {
        const moov = ascii.decode(await file.slice(offset + headerSize, offset + size).arrayBuffer());
        for (let at = moov.indexOf('stsd'); at !== -1; at = moov.indexOf('stsd', at + 4)) {
          const format = moov.slice(at + 16, at + 20);
          if (['hvc1', 'hev1', 'dvh1', 'dvhe'].includes(format)) return 'hevc';
          if (format === 'avc1' || format === 'avc3') return 'h264';
        }
        return null;
      }
      offset += size;
    }
  } catch (err) {
    console.error('[product-video] could not read the video header', err);
  }
  return null;
}

/** Loads the clip in a detached <video>: true = it has a picture, false = refused, null = no answer in time. */
function playsInBrowser(blob: Blob): Promise<boolean | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  return new Promise((resolve) => {
    const done = (result: boolean | null) => {
      clearTimeout(timer);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };
    const timer = setTimeout(() => done(null), 8000);
    // Audio only with no picture size means the browser cannot decode the video track.
    video.onloadedmetadata = () => done(video.videoWidth > 0);
    video.onerror = () => done(false);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = url;
  });
}

/** Storage answers most refusals with HTTP 400 and the real status inside the body. */
function refusal(status: number, body: string): string {
  let code = status;
  let text = body;
  try {
    const json = JSON.parse(body) as { statusCode?: string | number; error?: string; message?: string };
    code = Number(json.statusCode) || status;
    text = `${json.error ?? ''} ${json.message ?? ''}`;
  } catch {
    // not JSON (a proxy or gateway page): the status alone decides
  }
  if (code === 413 || /too large|maximum allowed size/i.test(text)) return 'This file is larger than storage allows. Choose a smaller file.';
  if (code === 415 || /mime/i.test(text)) return 'This file type is not supported. Choose another file.';
  if (code === 401 || /jwt|token.*expired/i.test(text)) return SIGNED_OUT_ERROR;
  if (code === 403 || /row-level security|unauthorized/i.test(text))
    return 'You do not have permission to upload this file. Contact your manager to check your access.';
  return 'Unable to upload the file. Please try again.';
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly detail: unknown,
  ) {
    super(message);
  }
}

/**
 * `storage.upload` reports no progress, so this is the same request sent with XMLHttpRequest, on the person's own session
 * (Storage policies apply). Rejects with an UploadError whose message is safe to show.
 */
export async function uploadProductFile(path: string, blob: Blob, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  const supabase = await getBrowserClient().catch((e: Error) => {
    throw new UploadError(e.message, e);
  });
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new UploadError(SIGNED_OUT_ERROR, error ?? 'no session');
  signal.throwIfAborted();

  const body = new FormData();
  body.append('cacheControl', '31536000');
  body.append('', blob);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const offline = () => (navigator.onLine === false ? OFFLINE_ERROR : INTERRUPTED_ERROR);
    xhr.open('POST', viaLocalProxy(`${SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/${PRODUCT_FILES_BUCKET}/${path}`));
    xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadError(refusal(xhr.status, xhr.responseText), { status: xhr.status, body: xhr.responseText.slice(0, 300) }));
    };
    xhr.onerror = () => reject(new UploadError(offline(), 'network error'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}
