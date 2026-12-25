/*
 * Strict ambient TypeScript declarations for the locally bundled `three` (0.183.x) APIs used by Room Camera Studio.
 * Keeps zero extra npm devDependencies while preserving full strict typechecking.
 */

declare module 'three' {
  export const SRGBColorSpace: string;
  export const ACESFilmicToneMapping: number;
  export const NeutralToneMapping: number;
  export const PCFShadowMap: number;
  export const DoubleSide: number;

  export const ColorManagement: {
    enabled: boolean;
  };

  export class Vector2 {
    x: number;
    y: number;
    constructor(x?: number, y?: number);
    set(x: number, y: number): this;
  }

  export class Vector3 {
    x: number;
    y: number;
    z: number;
    constructor(x?: number, y?: number, z?: number);
    set(x: number, y: number, z: number): this;
  }

  export class Euler {
    x: number;
    y: number;
    z: number;
    order: string;
    set(x: number, y: number, z: number, order?: string): this;
  }

  export class Box3 {
    min: Vector3;
    max: Vector3;
    constructor(min?: Vector3, max?: Vector3);
    setFromObject(object: Object3D): this;
    isEmpty(): boolean;
    getSize(target: Vector3): Vector3;
    getCenter(target: Vector3): Vector3;
  }

  export class Color {
    constructor(color?: number | string);
  }

  export class Object3D {
    position: Vector3;
    rotation: Euler;
    scale: Vector3;
    visible: boolean;
    castShadow: boolean;
    receiveShadow: boolean;
    children: Object3D[];
    add(...objects: Object3D[]): this;
    remove(...objects: Object3D[]): this;
    traverse(callback: (object: Object3D) => void): void;
    updateMatrixWorld(force?: boolean): void;
  }

  export class Group extends Object3D {
    constructor();
  }

  export class Scene extends Object3D {
    environment: Texture | null;
    environmentIntensity: number;
    background: Color | Texture | null;
    constructor();
  }

  export class Camera extends Object3D {
    lookAt(x: number | Vector3, y?: number, z?: number): void;
  }

  export class PerspectiveCamera extends Camera {
    fov: number;
    aspect: number;
    near: number;
    far: number;
    constructor(fov?: number, aspect?: number, near?: number, far?: number);
    updateProjectionMatrix(): void;
  }

  export class BufferGeometry {
    dispose(): void;
  }

  export class PlaneGeometry extends BufferGeometry {
    constructor(width?: number, height?: number, widthSegments?: number, heightSegments?: number);
  }

  export class Texture {
    colorSpace: string;
    needsUpdate: boolean;
    dispose(): void;
  }

  export class CanvasTexture extends Texture {
    constructor(canvas: HTMLCanvasElement);
  }

  export class Material {
    transparent: boolean;
    opacity: number;
    depthWrite: boolean;
    side: number;
    dispose(): void;
  }

  export class MeshBasicMaterial extends Material {
    map?: Texture | null;
    constructor(params?: {
      color?: number | string;
      map?: Texture | null;
      transparent?: boolean;
      opacity?: number;
      depthWrite?: boolean;
      side?: number;
    });
  }

  export class ShadowMaterial extends Material {
    constructor(params?: { color?: number | string; opacity?: number; transparent?: boolean });
  }

  export class Mesh extends Object3D {
    readonly isMesh: true;
    geometry: BufferGeometry;
    material: Material | Material[];
    constructor(geometry?: BufferGeometry, material?: Material | Material[]);
  }

  export class Light extends Object3D {
    intensity: number;
    dispose(): void;
  }

  export class AmbientLight extends Light {
    constructor(color?: number | string, intensity?: number);
  }

  export class HemisphereLight extends Light {
    constructor(skyColor?: number | string, groundColor?: number | string, intensity?: number);
  }

  export interface DirectionalLightShadow {
    mapSize: Vector2;
    radius: number;
    bias: number;
    normalBias: number;
    camera: {
      left: number;
      right: number;
      top: number;
      bottom: number;
      near: number;
      far: number;
      updateProjectionMatrix(): void;
    };
  }

  export class DirectionalLight extends Light {
    shadow: DirectionalLightShadow;
    target: Object3D;
    constructor(color?: number | string, intensity?: number);
  }

  export interface WebGLRenderTarget {
    texture: Texture;
    dispose(): void;
  }

  export class PMREMGenerator {
    constructor(renderer: WebGLRenderer);
    fromScene(scene: Scene, sigma?: number): WebGLRenderTarget;
    compileEquirectangularShader(): void;
    dispose(): void;
  }

  export class WebGLRenderer {
    domElement: HTMLCanvasElement;
    outputColorSpace: string;
    toneMapping: number;
    toneMappingExposure: number;
    shadowMap: {
      enabled: boolean;
      type: number;
    };
    constructor(params?: {
      canvas?: HTMLCanvasElement;
      alpha?: boolean;
      antialias?: boolean;
      preserveDrawingBuffer?: boolean;
      powerPreference?: 'default' | 'high-performance' | 'low-power';
    });
    setPixelRatio(value: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    setClearColor(color: number | string, alpha?: number): void;
    setAnimationLoop(callback: ((time: number) => void) | null): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
  }
}

declare module 'three/addons/loaders/GLTFLoader.js' {
  import type { Group } from 'three';

  export interface GLTF {
    scene: Group;
    scenes: Group[];
  }

  export class GLTFLoader {
    constructor();
    setCrossOrigin(crossOrigin: string): this;
    load(
      url: string,
      onLoad: (gltf: GLTF) => void,
      onProgress?: (event: ProgressEvent<EventTarget>) => void,
      onError?: (error: unknown) => void,
    ): void;
  }
}

declare module 'three/addons/environments/RoomEnvironment.js' {
  import type { Scene } from 'three';

  export class RoomEnvironment extends Scene {
    constructor();
    dispose(): void;
  }
}
