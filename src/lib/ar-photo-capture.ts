import { ExternalTexture, GLSL3, Mesh, NoBlending, PerspectiveCamera, PlaneGeometry, RawShaderMaterial, WebGLRenderTarget, type Object3D, type WebGLRenderer } from 'three';
import { Renderer } from '@google/model-viewer/lib/three-components/Renderer.js';
import { androidChromeMajor, isBlank, layFurnitureOnRoom, mayReadRoomCamera, photoSize, PHOTO_MARK } from '@/lib/ar-photo';

/*
 * Takes one photo of the live Android room view: the real room with the furniture in it. Fetched together with the 3D library, never
 * on its own (it holds three.js).
 *
 * The browser draws the room behind our page, so our own canvas only ever holds the furniture. The room itself is readable through
 * WebXR's `camera-access`, inside a camera frame and nowhere else. Two rules keep the room view itself safe:
 *  - it is asked for as an optional extra, so a refusal costs the photo and never the room view;
 *  - it is read on the one frame after a tap. three.js would read it on every frame as soon as it sees the feature, which is what
 *    crashed Chrome, so it is never told (`hideFromThree`).
 */

type Eye = {
  transform: { matrix: Float32Array };
  projectionMatrix: Float32Array;
  /** Only there when the browser lets the page read the room. */
  camera?: { width: number; height: number } | null;
};
type RoomFrame = { getViewerPose: (space: unknown) => { views: readonly Eye[] } | null | undefined };
type RoomSession = EventTarget & {
  enabledFeatures?: readonly string[];
  requestAnimationFrame: (run: (time: number, frame: RoomFrame) => void) => number;
};
type SessionInit = { optionalFeatures?: string[] };
type Xr = { requestSession: (mode: string, init?: SessionInit) => Promise<RoomSession> };

/** `camera`: this phone does not let the page read the room. `again`: nothing wrong, the moment was (tracking lost, view closing). */
export type RoomPhoto = { ok: true; blob: Blob } | { ok: false; reason: 'camera' | 'again' };

const CAMERA = 'camera-access';
const JPEG_QUALITY = 0.92;
/** Frames to wait for a picture (about a second), and how many black ones to put up with. */
const MAX_FRAMES = 30;
const MAX_BLANKS = 3;

/** The room view that is open and may be photographed. */
let room: RoomSession | null = null;

function mark(value: string | null) {
  try {
    if (value === null) localStorage.removeItem(PHOTO_MARK);
    else localStorage.setItem(PHOTO_MARK, value);
  } catch {
    // storage switched off: the version rule still holds
  }
}

function readMark(): string | null {
  try {
    return localStorage.getItem(PHOTO_MARK);
  } catch {
    return null;
  }
}

/** While this stays behind, the room camera is not asked for on this phone, until its browser is updated. */
const leaveMark = () => mark(String(androidChromeMajor(navigator.userAgent)));

/**
 * Leaves a mark for as long as the room view is open and on screen. A page that crashes cannot take it away again, so the next visit
 * opens the room without the camera: at worst one crash, never a phone that cannot use the room view.
 */
function guard(session: RoomSession) {
  const over = new AbortController();
  const { signal } = over;
  leaveMark();
  document.addEventListener('visibilitychange', () => (document.hidden ? mark(null) : leaveMark()), { signal });
  window.addEventListener('pagehide', () => mark(null), { signal });
  // The graphics chip gave up: the page lives on, but the mark stays.
  Renderer.singleton.canvas3D.addEventListener('webglcontextlost', () => over.abort(), { signal });
  session.addEventListener(
    'end',
    () => {
      room = null;
      if (signal.aborted) return;
      over.abort();
      mark(null);
    },
    { once: true },
  );
}

function hideFromThree(session: RoomSession) {
  const seen = (session.enabledFeatures ?? []).filter((feature) => feature !== CAMERA);
  Object.defineProperty(session, 'enabledFeatures', { configurable: true, value: seen });
}

/**
 * Call right before the room view is opened; it changes that one request and puts the browser's own function back. The returned
 * function does the same when no request was made. Does nothing where the camera must not be asked for.
 */
export function askForRoomCamera(): () => void {
  room = null;
  const { xr } = navigator as Navigator & { xr?: Xr };
  if (!xr || !mayReadRoomCamera(navigator.userAgent, readMark())) return () => {};
  const open = xr.requestSession;
  const restore = () => {
    if (Object.hasOwn(xr, 'requestSession')) delete (xr as Partial<Xr>).requestSession;
  };
  xr.requestSession = async (mode, init) => {
    restore();
    let session: RoomSession;
    try {
      session = await open.call(xr, mode, { ...init, optionalFeatures: [...(init?.optionalFeatures ?? []), CAMERA] });
    } catch {
      // Exactly the request the room view always made. If that one opens, the camera was the trouble on this phone.
      session = await open.call(xr, mode, init);
      leaveMark();
      return session;
    }
    if (session.enabledFeatures?.includes(CAMERA)) {
      hideFromThree(session);
      guard(session);
      room = session;
    }
    return session;
  };
  return restore;
}

/** False when the page may not read the room: say how to take a screenshot instead. */
export const canTakeRoomPhoto = () => room !== null;

/** One frame of the room and of the furniture in it, as they are on screen now. Never throws, and never ends the room view. */
export async function takeRoomPhoto(): Promise<RoomPhoto> {
  const session = room;
  if (!session) return { ok: false, reason: 'camera' };
  try {
    for (let blanks = 0; blanks < MAX_BLANKS; blanks += 1) {
      const shot = await nextShot(session);
      if (!shot) return { ok: false, reason: 'again' };
      const { size, layers } = shot;
      const [behind, furniture] = await layers;
      if (isBlank(behind)) continue; // the camera is still waking up
      return { ok: true, blob: await toJpeg(behind, furniture, size) };
    }
  } catch (err) {
    console.error('[3d] room photo', err);
  }
  room = null; // not on this phone: the next tap goes straight to the screenshot help
  return { ok: false, reason: 'camera' };
}

type Shot = { size: { width: number; height: number }; layers: Promise<[Uint8Array, Uint8Array]> };

/** Waits for a frame that has both a position and a camera picture, and draws from it. Null while the phone has lost its place. */
function nextShot(session: RoomSession): Promise<Shot | null> {
  return new Promise((resolve, reject) => {
    // A paused room view sends no frames at all.
    const timer = setTimeout(() => done(null), 3000);
    let left = MAX_FRAMES;
    let over = false;
    const done = (shot: Shot | null) => {
      over = true;
      clearTimeout(timer);
      resolve(shot);
    };
    const look = (_: number, frame: RoomFrame) => {
      if (over) return;
      try {
        const shot = drawLayers(frame);
        if (shot) return done(shot);
        left -= 1;
        if (left > 0) session.requestAnimationFrame(look);
        else if (shot === null) done(null);
        else throw new Error('No camera picture');
      } catch (err) {
        over = true;
        clearTimeout(timer);
        reject(err);
      }
    };
    // Runs after the library's own callback for the same frame, so the furniture is where the person sees it.
    session.requestAnimationFrame(look);
  });
}

/**
 * Draws room and furniture into two hidden pictures. Everything that needs the live frame happens before this returns. Null: the
 * phone does not know where it is; undefined: it does, but there is no camera picture in this frame.
 */
function drawLayers(frame: RoomFrame): Shot | null | undefined {
  const { threeRenderer: renderer, arRenderer } = Renderer.singleton as unknown as {
    threeRenderer: WebGLRenderer;
    arRenderer: { presentedScene: Object3D | null; placementBox: Object3D | null };
  };
  const scene = arRenderer.presentedScene;
  const view = frame.getViewerPose(renderer.xr.getReferenceSpace())?.views[0];
  if (!scene || !view) return null;
  if (!view.camera) return undefined;

  // The camera picture is bound behind three.js's back, so it must not believe an older one is still in place.
  renderer.state.unbindTexture();
  const binding = renderer.xr.getBinding() as { getCameraImage: (camera: unknown) => WebGLTexture | null } | null;
  const picture = binding?.getCameraImage(view.camera);
  if (!picture) return undefined;

  const layer = renderer.xr.getBaseLayer();
  const screen = layer?.framebufferWidth && layer.framebufferHeight ? { width: layer.framebufferWidth, height: layer.framebufferHeight } : view.camera;
  const size = photoSize(view.camera, screen);
  // Plain numbers, no colour space: the camera picture is ready for the screen, and must not be made lighter once more.
  const roomTarget = new WebGLRenderTarget(size.width, size.height, { depthBuffer: false });
  // Drawn with the colours and tone of the screen, not those of an in-between picture. The format is named because three.js would
  // otherwise pick two different ones for the smooth edges and for the result, and the graphics chip then copies nothing.
  const furnitureTarget = new WebGLRenderTarget(size.width, size.height, { depthBuffer: true, samples: 4, colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8' });
  furnitureTarget.isXRRenderTarget = true;

  const plane = new PlaneGeometry(2, 2);
  const paint = roomMaterial(picture);
  const quad = new Mesh(plane, paint);
  quad.frustumCulled = false;
  const clean = () => [roomTarget, furnitureTarget, plane, paint].forEach((part) => part.dispose());
  const eye = new PerspectiveCamera();
  eye.matrix.fromArray(view.transform.matrix).decompose(eye.position, eye.quaternion, eye.scale);
  eye.projectionMatrix.fromArray(view.projectionMatrix);
  eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

  const box = arRenderer.placementBox;
  const before = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, box: box?.visible ?? false };
  const read = (target: WebGLRenderTarget) => renderer.readRenderTargetPixelsAsync(target, 0, 0, size.width, size.height, new Uint8Array(size.width * size.height * 4));
  let layers: Shot['layers'];
  try {
    // While this is on, three.js draws with the headset cameras and their view sizes, whatever it is given.
    renderer.xr.enabled = false;
    renderer.autoClear = true;
    if (box) box.visible = false; // the outline shown while the piece is being moved
    renderer.setRenderTarget(roomTarget);
    renderer.render(quad, eye);
    renderer.setRenderTarget(furnitureTarget);
    renderer.render(scene, eye);
    layers = Promise.all([read(roomTarget), read(furnitureTarget)]);
  } catch (err) {
    clean();
    throw err;
  } finally {
    if (box) box.visible = before.box;
    renderer.autoClear = before.autoClear;
    renderer.xr.enabled = true;
    renderer.setRenderTarget(before.target);
  }
  layers.then(clean, clean);
  return { size, layers };
}

/** Copies the room picture as it is: no light, tone or colour change. Its first row is the bottom one, like everything drawn here. */
function roomMaterial(picture: WebGLTexture) {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { room: { value: new ExternalTexture(picture) } },
    vertexShader: 'in vec3 position; in vec2 uv; out vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'precision highp float; uniform sampler2D room; in vec2 at; out vec4 color; void main() { color = vec4(texture(room, at).rgb, 1.0); }',
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
}

async function toJpeg(behind: Uint8Array, furniture: Uint8Array, size: { width: number; height: number }): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('No canvas');
  const picture = context.createImageData(size.width, size.height);
  layFurnitureOnRoom(behind, furniture, picture.data, size);
  context.putImageData(picture, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  canvas.width = 0; // phones are slow to give a large canvas back
  if (!blob?.size) throw new Error('Empty photo');
  return blob;
}
