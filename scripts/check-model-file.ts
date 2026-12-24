/** Pure checks for the 3D model file rules (no database, no browser): npx tsx scripts/check-model-file.ts */
import { glbProblem, modelSizeLabel, modelSizeProblem, usdzProblem } from '../src/lib/model-file';

let failed = 0;
let count = 0;
const check = (name: string, ok: boolean) => {
  count += 1;
  if (!ok) {
    failed += 1;
    console.error(`  FAIL ${name}`);
  }
};

function glb(json: unknown, opts: { magic?: string; version?: number; claim?: number } = {}): Blob {
  let text = typeof json === 'string' ? json : JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(20 + body.length);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(opts.magic ?? 'glTF'), 0);
  view.setUint32(4, opts.version ?? 2, true);
  view.setUint32(8, opts.claim ?? out.length, true);
  view.setUint32(12, body.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(body, 20);
  return new Blob([out]);
}

async function main() {
  const mesh = { asset: { version: '2.0' }, meshes: [{}] };
  const says = async (file: Blob, words: RegExp) => words.test((await glbProblem(file)) ?? '');

  check('a plain model passes', (await glbProblem(glb(mesh))) === null);
  check('embedded data: textures pass', (await glbProblem(glb({ ...mesh, images: [{ uri: 'data:image/png;base64,AA' }], buffers: [{}] }))) === null);
  check('wrong header is refused', await says(glb(mesh, { magic: 'PK\u0003\u0004' }), /not a 3D model/));
  check('an empty file is refused', await says(new Blob([]), /not a 3D model/));
  check('a renamed photo is refused', await says(new Blob([new Uint8Array(500).fill(0xff)]), /not a 3D model/));
  check('glTF 1 is refused', await says(glb(mesh, { version: 1 }), /old format/));
  check('a cut-off file is refused', await says(glb(mesh, { claim: 9_000_000 }), /incomplete/));
  check('broken JSON is refused', await says(glb('{"meshes":['), /incomplete/));
  check('no object is refused', await says(glb({ asset: {} }), /no object/));
  check('external textures are refused', await says(glb({ ...mesh, images: [{ uri: 'wood.png' }] }), /separate files/));
  check('Draco is refused', await says(glb({ ...mesh, extensionsUsed: ['KHR_draco_mesh_compression'] }), /Draco/));
  check('KTX2 is refused', await says(glb({ ...mesh, extensionsRequired: ['KHR_texture_basisu'] }), /KTX2/));
  check('required Meshopt is refused', await says(glb({ ...mesh, extensionsRequired: ['EXT_meshopt_compression'] }), /Meshopt/));
  check('optional Meshopt has a plain copy, so it passes', (await glbProblem(glb({ ...mesh, extensionsUsed: ['EXT_meshopt_compression'] }))) === null);
  check('ordinary material extensions pass', (await glbProblem(glb({ ...mesh, extensionsUsed: ['KHR_materials_clearcoat', 'KHR_texture_transform'] }))) === null);

  check('a zip header passes as usdz', (await usdzProblem(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0])]))) === null);
  check('anything else is not a usdz', (await usdzProblem(glb(mesh))) !== null);

  const sofa = { width: 1.823, depth: 0.88, height: 0.76 };
  check('size label is in centimetres', modelSizeLabel(sofa) === 'W 182 × D 88 × H 76 cm');
  check('a sofa has a sensible size', modelSizeProblem(sofa) === null);
  check('millimetres read as metres are caught', /larger/.test(modelSizeProblem({ width: 1823, depth: 880, height: 760 }) ?? ''));
  check('a toy is caught', /smaller/.test(modelSizeProblem({ width: 0.0182, depth: 0.0088, height: 0.0076 }) ?? ''));

  console.log(`check-model-file: ${count - failed} of ${count} passed`);
  if (failed) process.exit(1);
}
void main();
