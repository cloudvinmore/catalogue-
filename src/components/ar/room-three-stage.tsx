'use client';

import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type * as ThreeNS from 'three';
import {
  computeNormalizedModelFit,
  STUDIO_CAMERA_DISTANCE,
  STUDIO_CAMERA_FOV_DEG,
  transformToWorldPosition,
  type NormalizedModelFit,
  type RoomTransform,
} from '@/lib/ar/room-studio-math';
import { cn } from '@/lib/utils';

export type RoomThreeStageHandle = {
  /** Forces an immediate render pass and returns the WebGL canvas for HD photo compositing. */
  renderNow: () => HTMLCanvasElement | null;
  /** True once the .glb is loaded and normalized in the scene. */
  isReady: () => boolean;
};

type StageProps = {
  src: string;
  alt: string;
  transform: RoomTransform;
  hidden?: boolean;
  onStatusChange?: (status: 'loading' | 'ready' | 'failed', progress?: number) => void;
  className?: string;
  ref?: React.Ref<RoomThreeStageHandle>;
};

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'lightMap',
  'envMap',
] as const;

function disposeMaterial(mat: ThreeNS.Material) {
  const rec = mat as unknown as Record<string, unknown>;
  for (const slot of TEXTURE_SLOTS) {
    const tex = rec[slot] as { dispose?: () => void } | null | undefined;
    tex?.dispose?.();
  }
  mat.dispose();
}

function disposeObjectTree(root: ThreeNS.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as ThreeNS.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) disposeMaterial(m);
    } else if (mesh.material) {
      disposeMaterial(mesh.material);
    }
  });
}

/** Creates a soft elliptical contact-shadow texture so legs feel grounded on both light tiles and dark timber. */
function buildContactShadowTexture(THREE: typeof ThreeNS): ThreeNS.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, half * 0.08, half, half, half);
    grad.addColorStop(0, 'rgba(14, 12, 10, 0.52)');
    grad.addColorStop(0.45, 'rgba(14, 12, 10, 0.24)');
    grad.addColorStop(0.78, 'rgba(14, 12, 10, 0.06)');
    grad.addColorStop(1, 'rgba(14, 12, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}

/**
 * Transparent Three.js WebGL stage rendered cleanly over the live (or frozen) room camera feed.
 *
 * - Dynamically imports `three`, `GLTFLoader`, and `RoomEnvironment` only when mounted (0 KB on product page first load).
 * - Single WebGLRenderer with `alpha: true, antialias: true, preserveDrawingBuffer: true`, pixel ratio capped at 2.
 * - Auto-normalizes any .glb bounding box to ~48% viewport height with its base seated at y = 0.
 * - Uses PCFShadowMap + soft contact shadow disc + neutral RoomEnvironment IBL.
 * - Strictly disposes every geometry, material, texture, render target, and renderer on unmount, and pauses on `visibilitychange`.
 */
export function RoomThreeStage({ src, alt, transform, hidden = false, onStatusChange, className, ref }: StageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const transformRef = useRef(transform);
  const hiddenRef = useRef(hidden);
  const onStatusRef = useRef(onStatusChange);
  useEffect(() => {
    transformRef.current = transform;
    hiddenRef.current = hidden;
    onStatusRef.current = onStatusChange;
  });

  const [reloadKey, setReloadKey] = useState(0);
  const [failed, setFailed] = useState(false);

  const engineRef = useRef<{
    ready: boolean;
    dirty: boolean;
    applyAndRender: () => HTMLCanvasElement | null;
  }>({
    ready: false,
    dirty: true,
    applyAndRender: () => null,
  });

  // Trigger a render whenever transform or visibility changes (no continuous 60fps burn when stationary).
  useEffect(() => {
    engineRef.current.dirty = true;
    engineRef.current.applyAndRender();
  }, [transform, hidden]);

  useImperativeHandle(ref, () => ({
    renderNow: () => engineRef.current.applyAndRender(),
    isReady: () => engineRef.current.ready,
  }));

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let renderer: ThreeNS.WebGLRenderer | null = null;
    let scene: ThreeNS.Scene | null = null;
    let camera: ThreeNS.PerspectiveCamera | null = null;
    let pmrem: ThreeNS.PMREMGenerator | null = null;
    let envTarget: ThreeNS.WebGLRenderTarget | null = null;
    let envScene: { dispose?: () => void } | null = null;
    let contactTex: ThreeNS.CanvasTexture | null = null;
    let modelGroup: ThreeNS.Group | null = null;
    let rig: ThreeNS.Group | null = null;
    let shadowPlaneMat: ThreeNS.ShadowMaterial | null = null;
    let contactPlaneMat: ThreeNS.MeshBasicMaterial | null = null;
    let shadowPlaneGeo: ThreeNS.PlaneGeometry | null = null;
    let contactPlaneGeo: ThreeNS.PlaneGeometry | null = null;
    let fit: NormalizedModelFit | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let onVisibility: (() => void) | null = null;
    let viewW = Math.max(1, container.clientWidth || window.innerWidth);
    let viewH = Math.max(1, container.clientHeight || window.innerHeight);

    setFailed(false);
    engine.ready = false;
    onStatusRef.current?.('loading', 0.06);

    const applyTransform = () => {
      if (!rig || !renderer || !scene || !camera) return;
      const t = transformRef.current;
      const isHidden = hiddenRef.current;

      rig.visible = !isHidden;
      const { worldX, worldY } = transformToWorldPosition(t, viewW, viewH, STUDIO_CAMERA_FOV_DEG, STUDIO_CAMERA_DISTANCE);
      rig.position.set(worldX, worldY, 0);
      rig.scale.set(t.scale, t.scale, t.scale);
      // Tilt around X (camera perspective toward floor) then yaw around Y (360° piece rotation)
      rig.rotation.set((t.tiltDeg * Math.PI) / 180, (t.rotationDeg * Math.PI) / 180, 0, 'XYZ');

      renderer.toneMappingExposure = t.brightness;
      if (shadowPlaneMat) shadowPlaneMat.opacity = 0.28 * t.shadow;
      if (contactPlaneMat) contactPlaneMat.opacity = 0.62 * t.shadow;
    };

    const renderFrame = (): HTMLCanvasElement | null => {
      if (disposed || !renderer || !scene || !camera) return null;
      applyTransform();
      rig?.updateMatrixWorld(true);
      renderer.render(scene, camera);
      engine.dirty = false;
      return renderer.domElement;
    };

    engine.applyAndRender = renderFrame;

    async function boot() {
      const [THREE, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([
        import('three'),
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/environments/RoomEnvironment.js'),
      ]);
      if (disposed || !canvas || !container) return;

      THREE.ColorManagement.enabled = true;

      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = transformRef.current.brightness;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;

      viewW = Math.max(1, container.clientWidth || window.innerWidth);
      viewH = Math.max(1, container.clientHeight || window.innerHeight);
      renderer.setSize(viewW, viewH, false);

      scene = new THREE.Scene();

      // Neutral studio IBL for natural wood grain, upholstery sheen, and brushed metal reflections
      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envScene = roomEnv;
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.85;

      camera = new THREE.PerspectiveCamera(STUDIO_CAMERA_FOV_DEG, viewW / viewH, 0.05, 80);
      camera.position.set(0, 0.35, STUDIO_CAMERA_DISTANCE);
      camera.lookAt(0, 0, 0);

      // Soft architectural lighting: ambient fill + hemisphere bounce + soft key shadow light
      const ambient = new THREE.AmbientLight(0xffffff, 0.3);
      const hemi = new THREE.HemisphereLight(0xfffdf8, 0xc4bbb0, 0.65);
      const key = new THREE.DirectionalLight(0xfffaf2, 1.35);
      key.position.set(2.4, 5.2, 3.4);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.radius = 4;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
      key.shadow.camera.left = -2.8;
      key.shadow.camera.right = 2.8;
      key.shadow.camera.top = 2.8;
      key.shadow.camera.bottom = -2.8;
      key.shadow.camera.near = 0.5;
      key.shadow.camera.far = 16;
      key.shadow.camera.updateProjectionMatrix();

      scene.add(ambient, hemi, key);

      rig = new THREE.Group();
      scene.add(rig);

      // Ground shadow receiver + soft radial contact shadow disc directly under the legs (y = 0)
      shadowPlaneGeo = new THREE.PlaneGeometry(5.5, 5.5);
      shadowPlaneMat = new THREE.ShadowMaterial({ color: 0x0e0c0a, opacity: 0.28 * transformRef.current.shadow, transparent: true });
      const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = -0.002;
      shadowPlane.receiveShadow = true;
      rig.add(shadowPlane);

      contactTex = buildContactShadowTexture(THREE);
      contactPlaneGeo = new THREE.PlaneGeometry(1, 1);
      contactPlaneMat = new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        opacity: 0.62 * transformRef.current.shadow,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const contactPlane = new THREE.Mesh(contactPlaneGeo, contactPlaneMat);
      contactPlane.rotation.x = -Math.PI / 2;
      contactPlane.position.y = -0.004;
      rig.add(contactPlane);

      // Load the .glb directly from its signed URL (or local fixture)
      const loader = new GLTFLoader();
      loader.setCrossOrigin('anonymous');

      loader.load(
        src,
        (gltf) => {
          if (disposed || !rig || !scene || !renderer || !camera) {
            disposeObjectTree(gltf.scene);
            return;
          }

          gltf.scene.traverse((child) => {
            const mesh = child as ThreeNS.Mesh;
            if (mesh.isMesh) {
              mesh.castShadow = true;
              mesh.receiveShadow = true;
            }
          });

          const rawBox = new THREE.Box3().setFromObject(gltf.scene);
          const bounds = rawBox.isEmpty()
            ? { min: { x: -0.5, y: 0, z: -0.5 }, max: { x: 0.5, y: 1, z: 0.5 } }
            : {
                min: { x: rawBox.min.x, y: rawBox.min.y, z: rawBox.min.z },
                max: { x: rawBox.max.x, y: rawBox.max.y, z: rawBox.max.z },
              };

          fit = computeNormalizedModelFit(bounds, viewW, viewH);

          modelGroup = new THREE.Group();
          gltf.scene.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
          modelGroup.add(gltf.scene);
          modelGroup.scale.set(fit.baseScale, fit.baseScale, fit.baseScale);
          rig.add(modelGroup);

          // Match contact shadow footprint to the piece's base dimensions
          const shadowW = Math.max(0.55, fit.width * 1.48);
          const shadowD = Math.max(0.55, fit.depth * 1.48);
          contactPlane.scale.set(shadowW, shadowD, 1);

          engine.ready = true;
          engine.dirty = true;
          onStatusRef.current?.('ready', 1);
          renderFrame();

          // On-demand animation loop: only renders when dirty and pauses completely when tab is hidden
          const tick = () => {
            if (disposed || document.hidden) return;
            if (engine.dirty) renderFrame();
          };
          renderer.setAnimationLoop(tick);

          onVisibility = () => {
            if (!renderer || disposed) return;
            if (document.hidden) {
              renderer.setAnimationLoop(null);
            } else {
              engine.dirty = true;
              renderer.setAnimationLoop(tick);
            }
          };
          document.addEventListener('visibilitychange', onVisibility);
        },
        (evt) => {
          if (disposed) return;
          if (evt.total > 0) {
            onStatusRef.current?.('loading', Math.min(0.95, evt.loaded / evt.total));
          }
        },
        (err) => {
          if (disposed) return;
          console.error('[room-studio] failed to load 3D model', err);
          setFailed(true);
          onStatusRef.current?.('failed', 0);
        },
      );

      resizeObserver = new ResizeObserver((entries) => {
        if (disposed || !renderer || !camera) return;
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width < 1 || rect.height < 1) return;
        viewW = rect.width;
        viewH = rect.height;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(viewW, viewH, false);
        camera.aspect = viewW / viewH;
        camera.updateProjectionMatrix();
        engine.dirty = true;
        renderFrame();
      });
      resizeObserver.observe(container);
    }

    void boot().catch((err) => {
      if (disposed) return;
      console.error('[room-studio] WebGL boot failed', err);
      setFailed(true);
      onStatusRef.current?.('failed', 0);
    });

    return () => {
      disposed = true;
      engine.ready = false;
      engine.applyAndRender = () => null;
      resizeObserver?.disconnect();
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
      if (renderer) renderer.setAnimationLoop(null);
      if (modelGroup) disposeObjectTree(modelGroup);
      shadowPlaneGeo?.dispose();
      shadowPlaneMat?.dispose();
      contactPlaneGeo?.dispose();
      contactPlaneMat?.dispose();
      contactTex?.dispose();
      envTarget?.dispose();
      envScene?.dispose?.();
      pmrem?.dispose();
      renderer?.dispose();
    };
  }, [src, reloadKey]);

  return (
    <div ref={containerRef} className={cn('relative size-full', className)}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={alt}
        className="block size-full touch-none bg-transparent"
      />
      {failed ? (
        <div role="alert" className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center p-6">
          <div className="glass-scrim flex max-w-xs flex-col items-center gap-3 rounded-panel p-5 text-center text-on-scrim">
            <p className="text-[15px] font-medium text-pretty">Unable to load the 3D furniture model. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="press-sm inline-flex h-11 items-center justify-center rounded-full bg-on-scrim px-5 text-sm font-semibold text-scrim"
            >
              Try again
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
