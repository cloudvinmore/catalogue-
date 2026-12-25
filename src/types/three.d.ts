/**
 * The few parts of three.js that lib/ar-photo-capture.ts uses (three ships no types of its own). Only that file may import it: see
 * scripts/check-bundle.ts.
 */
declare module 'three' {
  export class Matrix4 {
    fromArray(values: ArrayLike<number>): this;
    copy(from: Matrix4): this;
    invert(): this;
    decompose(position: unknown, quaternion: unknown, scale: unknown): this;
  }
  export class Object3D {
    visible: boolean;
    frustumCulled: boolean;
    readonly position: unknown;
    readonly quaternion: unknown;
    readonly scale: unknown;
    matrix: Matrix4;
  }
  export class Camera extends Object3D {
    projectionMatrix: Matrix4;
    projectionMatrixInverse: Matrix4;
  }
  export class PerspectiveCamera extends Camera {}
  export class PlaneGeometry {
    constructor(width: number, height: number);
    dispose(): void;
  }
  export class ExternalTexture {
    constructor(source: WebGLTexture);
  }
  export class RawShaderMaterial {
    constructor(options: Record<string, unknown>);
    dispose(): void;
  }
  export class Mesh extends Object3D {
    constructor(geometry: PlaneGeometry, material: RawShaderMaterial);
  }
  export class WebGLRenderTarget {
    constructor(width: number, height: number, options?: { samples?: number; internalFormat?: string; depthBuffer?: boolean; colorSpace?: string });
    isXRRenderTarget?: boolean;
    dispose(): void;
  }
  export class WebGLRenderer {
    autoClear: boolean;
    outputColorSpace: string;
    state: { unbindTexture(): void };
    xr: {
      enabled: boolean;
      getReferenceSpace(): unknown;
      getBinding(): unknown;
      getBaseLayer(): { framebufferWidth?: number; framebufferHeight?: number } | null;
    };
    getRenderTarget(): WebGLRenderTarget | null;
    setRenderTarget(target: WebGLRenderTarget | null): void;
    render(scene: Object3D, camera: Camera): void;
    readRenderTargetPixelsAsync(target: WebGLRenderTarget, x: number, y: number, width: number, height: number, buffer: Uint8Array): Promise<Uint8Array>;
  }
  export const GLSL3: string;
  export const NoBlending: number;
}
