/*
 * What a supplier calls an item, matched to the category names INDFURN really has. Pure words, no database.
 * "Table frame" finds every table category, "coffee table" finds Centre Table, "茶几" too.
 */

/** Longest first: 餐桌 is a dining table, 桌 any table. */
const CHINESE: [string, string][] = [
  ['床头柜', 'bedside table'], ['茶几', 'centre table'], ['餐桌', 'dining table'], ['边几', 'side table'], ['角几', 'side table'], ['吧椅', 'bar stool'],
  ['吧凳', 'bar stool'], ['餐椅', 'dining chair'], ['沙发', 'sofa'], ['书桌', 'desk'], ['凳', 'stool'], ['椅', 'chair'], ['桌', 'table'], ['床', 'bed'], ['柜', 'cabinet'], ['镜', 'mirror'], ['灯', 'lamp'],
];

/** One word for words that mean the same piece. */
const SAME: Record<string, string> = {
  center: 'centre', coffee: 'centre', tea: 'centre', cocktail: 'centre', centre: 'centre',
  couch: 'sofa', settee: 'sofa', loveseat: 'sofa', ottoman: 'stool', pouf: 'stool', pouffe: 'stool', barstool: 'stool', footstool: 'stool',
  sideboard: 'cabinet', cupboard: 'cabinet', credenza: 'cabinet', end: 'side', corner: 'side', nightstand: 'bedside', armchair: 'chair', seat: 'chair',
  dinning: 'dining', dinner: 'dining', shelve: 'shelf', bookshelf: 'shelf', bookcase: 'shelf',
};

/** Words that say nothing about the kind of piece. */
const FILLER = new Set(['frame', 'set', 'furniture', 'base', 'leg', 'top', 'and', 'the', 'with', 'for', 'of', 'a', 'an', 'item', 'piece', 'pcs', 'modern', 'new', 'metal', 'wood', 'wooden', 'steel']);
/** The piece itself. When every word cannot be matched, this one decides. */
const PIECES = ['table', 'chair', 'sofa', 'stool', 'bed', 'desk', 'cabinet', 'bench', 'shelf', 'mirror', 'lamp', 'recliner', 'wardrobe', 'console', 'rack', 'swing', 'lounger'];

function words(text: string): string[] {
  let t = text.toLowerCase();
  for (const [from, to] of CHINESE) t = t.replaceAll(from, ` ${to} `);
  return [
    ...new Set(
      t
        .split(/[^a-z]+/)
        .filter(Boolean)
        .map((w) => (w === 'shelves' ? 'shelf' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
        .map((w) => (Object.hasOwn(SAME, w) ? SAME[w] : w))
        .filter((w) => !FILLER.has(w)),
    ),
  ];
}

/** The real category names meant by `asked`, or none. Every word must fit; failing that, the piece (table, chair, ...) alone. */
export function resolveCategories(asked: string, names: readonly string[]): string[] {
  const wanted = words(asked);
  const plain = asked.trim().toLowerCase();
  const known = names.map((name) => ({ name, words: words(name) }));
  if (wanted.length > 0) {
    const all = known.filter((k) => wanted.every((w) => k.words.includes(w)));
    if (all.length > 0) return all.map((k) => k.name);
    const piece = wanted.findLast((w) => PIECES.includes(w));
    const some = piece ? known.filter((k) => k.words.includes(piece)) : [];
    if (some.length > 0) return some.map((k) => k.name);
  }
  return plain.length >= 3 ? names.filter((n) => n.toLowerCase().includes(plain)) : [];
}
