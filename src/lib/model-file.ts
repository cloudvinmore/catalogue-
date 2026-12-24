/*
 * Checks a 3D model file on the device before it is uploaded (064). Pure: no React, no DOM, no network, so
 * scripts/check-model-file.ts can run it. A .glb is a 12-byte header, then a JSON chunk that lists everything in the file.
 */

/** Phones open a model of this size quickly; above it the uploader suggests a lighter export. */
export const MODEL_LIGHT_BYTES = 8 * 1024 * 1024;
/** Google's own room viewer, the fallback on Android, refuses files above this. */
export const MODEL_ANDROID_BYTES = 15 * 1024 * 1024;

export type ModelSize = { width: number; depth: number; height: number };

const NOT_GLB = 'This file is not a 3D model the app can open. Export it from your 3D software as .glb (glTF Binary).';
const DAMAGED = 'This 3D model is incomplete or damaged. Export it again, then upload the new file.';
const EXTERNAL = 'This 3D model keeps its textures in separate files. Export it again as one .glb with the textures included.';
const COMPRESSED = (name: string) => `This 3D model uses ${name} compression, which the viewer does not open. Export it again with compression turned off.`;
const EMPTY = 'There is no object in this 3D model. Check what you selected before exporting it.';

/** Reading these needs a decoder the app does not ship (the library would fetch one from another company's server). */
const DECODERS: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco',
  EXT_meshopt_compression: 'Meshopt',
  KHR_meshopt_compression: 'Meshopt',
  KHR_texture_basisu: 'KTX2 texture',
};

type Gltf = {
  meshes?: unknown[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
};

/** A sentence saying what is wrong with a .glb, or null when it can be uploaded. */
export async function glbProblem(file: Blob): Promise<string | null> {
  if (file.size < 20) return NOT_GLB;
  const head = new DataView(await file.slice(0, 20).arrayBuffer());
  // 0x67 0x6C 0x54 0x46 = "glTF"
  if (head.getUint32(0) !== 0x676c5446) return NOT_GLB;
  if (head.getUint32(4, true) !== 2) return 'This 3D model uses an old format. Export it again as glTF 2.0 (.glb).';
  const jsonLength = head.getUint32(12, true);
  if (head.getUint32(8, true) > file.size || head.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLength > file.size) return DAMAGED;

  let gltf: Gltf;
  try {
    gltf = JSON.parse(await file.slice(20, 20 + jsonLength).text()) as Gltf;
  } catch {
    return DAMAGED;
  }
  if (!gltf || typeof gltf !== 'object') return DAMAGED;
  if (!gltf.meshes?.length) return EMPTY;
  const needed = [...(gltf.extensionsRequired ?? []), ...(gltf.extensionsUsed ?? []).filter((name) => !/meshopt/i.test(name))];
  const blocked = needed.find((name) => Object.hasOwn(DECODERS, name));
  if (blocked) return COMPRESSED(DECODERS[blocked]);
  if ([...(gltf.buffers ?? []), ...(gltf.images ?? [])].some((part) => part.uri && !part.uri.startsWith('data:'))) return EXTERNAL;
  return null;
}

/** A .usdz is an uncompressed zip: it starts with "PK\x03\x04". */
export async function usdzProblem(file: Blob): Promise<string | null> {
  if (file.size >= 4 && new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0) === 0x504b0304) return null;
  return 'This file is not a .usdz model. Leave it out: iPhone and iPad use the .glb file.';
}

/** "W 182 × D 88 × H 76 cm" from the model's own size in metres. */
export function modelSizeLabel({ width, depth, height }: ModelSize): string {
  const cm = (metres: number) => {
    const value = metres * 100;
    return value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  };
  return `W ${cm(width)} × D ${cm(depth)} × H ${cm(height)} cm`;
}

/** The room view uses the model's own size, so a file exported in the wrong unit would stand there as a toy or a building. */
export function modelSizeProblem({ width, depth, height }: ModelSize): string | null {
  const longest = Math.max(width, depth, height);
  if (longest > 6) return 'That is larger than furniture. Set the export unit to metres, then upload the file again.';
  if (longest < 0.1) return 'That is smaller than furniture. Set the export unit to metres, then upload the file again.';
  return null;
}
