// First-load JavaScript of the finished build in .next: npx tsx scripts/check-bundle.ts [--json]. Run `npm run build` first.
// Reads files only. Fails when a heavy library is back in a page's first load instead of arriving when it is needed.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const root = path.join(__dirname, '..', '.next');
const manifestFile = path.join(root, 'app-build-manifest.json');
if (!fs.existsSync(manifestFile) || !fs.existsSync(path.join(root, 'BUILD_ID'))) {
  console.error('No finished build in .next. Run `npm run build` first.');
  process.exit(1);
}
const pages = (JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as { pages: Record<string, string[]> }).pages;

/** Text only that library's own code holds (every part must be in the same file), so a call to it is never mistaken for it. */
const LIBRARIES: { name: string; marks: string[] }[] = [
  { name: 'three', marks: ['THREE.WebGLRenderer'] },
  { name: 'model-viewer', marks: ['camera-orbit', 'shadow-softness'] },
  { name: 'jspdf', marks: ['putTotalPages', 'compressPdf'] },
  { name: 'xlsx', marks: ['sheet_to_json', 'SheetNames', 'Unsupported ZIP'] },
  { name: 'QR decoder', marks: ['ReedSolomonException'] },
  { name: 'Supabase browser client', marks: ['GoTrueClient'] },
  { name: 'photo compressor', marks: ['alwaysKeepResolution'] },
];
const ZOD = ['invalid_type', 'unrecognized_keys'];

const js = new Map<string, { gz: number; text: string }>();
const load = (file: string) => {
  let f = js.get(file);
  if (!f) {
    const raw = fs.readFileSync(path.join(root, file));
    js.set(file, (f = { gz: gzipSync(raw).length, text: raw.toString('utf8') }));
  }
  return f;
};
const holds = (file: string, marks: string[]) => marks.every((m) => load(file).text.includes(m));

/** A page's own files and those of every layout above it. */
const firstLoad = (page: string) => {
  const files = new Set(pages[page]);
  const parts = page.split('/').slice(0, -1);
  for (let i = parts.length; i > 0; i--) for (const f of pages[`${parts.slice(0, i).join('/') || ''}/layout`] ?? []) files.add(f);
  return [...files].filter((f) => f.endsWith('.js'));
};

const problems: string[] = [];
const sizes: Record<string, number> = {};
const zodPages: string[] = [];
for (const page of Object.keys(pages).filter((p) => p.endsWith('/page')).sort()) {
  const files = firstLoad(page);
  const route = page.replace(/\/page$/, '').replace(/\/\([^)]+\)/g, '') || '/';
  sizes[route] = Math.round(files.reduce((sum, f) => sum + load(f).gz, 0) / 1024);
  for (const lib of LIBRARIES) if (files.some((f) => holds(f, lib.marks))) problems.push(`${route}: ${lib.name}`);
  if (files.some((f) => holds(f, ZOD))) zodPages.push(route);
}
const shell = pages['/(internal)/layout'] ?? [];
if (!shell.length) problems.push('the staff layout is missing from the build manifest');
if (shell.some((f) => f.endsWith('.js') && holds(f, ZOD))) problems.push('staff shell (every staff page): zod');

// The marks themselves: a library nobody can find anywhere means its mark went stale, and the check above proves nothing.
const all = fs.readdirSync(path.join(root, 'static', 'chunks'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.js')).map((f) => `static/chunks/${f.replaceAll('\\', '/')}`);
for (const lib of [...LIBRARIES, { name: 'zod', marks: ZOD }]) if (!all.some((f) => holds(f, lib.marks))) problems.push(`no file of the build holds "${lib.name}": update its marks in scripts/check-bundle.ts`);

if (process.argv.includes('--json')) console.log(JSON.stringify(sizes));
else {
  for (const [route, kb] of Object.entries(sizes).sort((a, b) => b[1] - a[1])) console.log(String(kb).padStart(4), 'KB', route);
  console.log(`zod in the first load of ${zodPages.length} of ${Object.keys(sizes).length} pages`);
}
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`);
  process.exitCode = 1;
}
