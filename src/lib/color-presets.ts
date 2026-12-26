// Common furniture finishes for the product forms: picking a swatch names the colour, typing the name picks the swatch.
// Client-safe, static (never built during render).

export type ColorPreset = { name: string; hex: string };

export const COLOR_PRESETS: readonly ColorPreset[] = [
  { name: 'Walnut', hex: '#5C3A21' },
  { name: 'Teak', hex: '#8B5A2B' },
  { name: 'Honey', hex: '#B98142' },
  { name: 'Natural', hex: '#C9A474' },
  { name: 'Brown', hex: '#6B4423' },
  { name: 'Beige', hex: '#D9C7A7' },
  { name: 'White', hex: '#F4F1EA' },
  { name: 'Grey', hex: '#8C8C88' },
  { name: 'Black', hex: '#1F1F1F' },
  { name: 'Red', hex: '#B42318' },
  { name: 'Blue', hex: '#1F4E79' },
  { name: 'Green', hex: '#3F6B4F' },
];

const BY_NAME = new Map(COLOR_PRESETS.map((p) => [p.name.toLowerCase(), p]));
const BY_HEX = new Map(COLOR_PRESETS.map((p) => [p.hex.toLowerCase(), p]));

export const presetByName = (name: string) => BY_NAME.get(name.trim().toLowerCase());
export const presetByHex = (hex: string) => BY_HEX.get(hex.trim().toLowerCase());

/** The finish the add form used to fill in by itself (Teak). On a colour not called teak it means "never chosen". */
const OLD_DEFAULT_HEX = '#8b5a2b';
/** A sample with no finish recorded: a soft two-tone, so it reads as a sample and not as an empty box or a brown one. */
export const NO_FINISH = 'linear-gradient(135deg, var(--surface), var(--line-strong))';

/** Stored colour names that say nothing useful ("Standard", "NA", "Default"). */
export const GENERIC_COLOUR_RE =
  /^(default|standard|std|na|n\/a|none|null|undefined|nil|colou?r|colou?rs|as shown|as per image|as in image|multi|multicolou?r|-+|\.+)$/i;

/** A product's one colour is only a stand-in ("Standard", no finish recorded): its sample would be an empty box, so none is drawn. */
export const isStandInColour = (hex: string | null | undefined, name: string) =>
  (!name.trim() || GENERIC_COLOUR_RE.test(name.trim())) && swatchBackground(hex, name) === NO_FINISH;

/** The finish a colour's name asks for: "Walnut", "Matte black", "Light gray". */
function presetInName(name: string): ColorPreset | undefined {
  const words = name.toLowerCase().replace(/gray/g, 'grey').split(/[^a-z]+/);
  return presetByName(name) ?? words.map((w) => BY_NAME.get(w)).find(Boolean);
}

/**
 * The CSS background of a colour's sample: its recorded value; when that is missing (or the old brown default) the finish its
 * name asks for; else `NO_FINISH`. Pass the name wherever there is one.
 */
export function swatchBackground(hex: string | null | undefined, name?: string | null): string {
  if (hex && (name == null || hex.toLowerCase() !== OLD_DEFAULT_HEX || /teak/i.test(name))) return hex;
  return (name ? presetInName(name)?.hex : undefined) ?? NO_FINISH;
}

/**
 * A stored colour name as people read it: one space between words, sentence case, no trailing dots ("coco" -> "Coco",
 * "OLIVE GREEN" -> "Olive green", "gray" -> "Grey"). A supplier's shade code of up to three letters stays in capitals ("rdb" -> "RDB"):
 * what it stands for is the supplier's to say, never guessed here. Display only: filters, links and documents keep the stored name.
 */
export function colourLabel(name: string): string {
  const clean = name.replace(/[_\s]+/g, ' ').replace(/[.…\s]+$/u, '').trim();
  if (!clean) return name.trim();
  // No vowel, or already in capitals: a code, not a word.
  if (/^[a-z]{1,3}$/i.test(clean) && (!/[aeiouy]/i.test(clean) || (clean === clean.toUpperCase() && !BY_NAME.has(clean.toLowerCase()) && clean !== 'TAN'))) return clean.toUpperCase();
  const words = clean.toLowerCase().replace(/\bgray\b/g, 'grey');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const COLOUR_FAMILIES = ['Whites & creams', 'Greys & blacks', 'Woods & browns', 'Reds & oranges', 'Yellows & golds', 'Greens', 'Blues & purples', 'Other'] as const;
export type ColourFamily = (typeof COLOUR_FAMILIES)[number];

/** Checked in this order against the LAST colour word of a name, so "Olive green" is a green and "Dark brown" a brown. */
const FAMILY_WORDS: [ColourFamily, RegExp][] = [
  ['Whites & creams', /^(white|cream|ivory|beige|sand|pearl|off-?white|bone|linen|skin|natural)$/],
  ['Greys & blacks', /^(grey|gray|black|charcoal|graphite|silver|ash|anthracite)$/],
  ['Woods & browns', /^(brown|teak|walnut|coffee|coco|cocoa|chocolate|caramel|honey|oak|wenge|tan|mocha|camel|mahogany|rosewood|cherry)$/],
  ['Reds & oranges', /^(red|maroon|orange|rust|terracotta|pink|burgundy|wine|coral|peach)$/],
  ['Yellows & golds', /^(yellow|gold|golden|mustard|brass|copper|bronze)$/],
  ['Greens', /^(green|olive|lime|pista|pistachio|mint|sage|emerald)$/],
  ['Blues & purples', /^(blue|navy|teal|peacock|turquoise|aqua|purple|violet|lavender|indigo)$/],
];

/** Where a colour belongs in the picker: by the words of its name, else by its recorded shade, else Other. */
export function colourFamily(name: string, hex?: string | null): ColourFamily {
  const words = name.toLowerCase().split(/[^a-z]+/).filter(Boolean).reverse();
  for (const w of words) {
    const hit = FAMILY_WORDS.find(([, re]) => re.test(w));
    if (hit) return hit[0];
  }
  if (GENERIC_COLOUR_RE.test(name.trim()) || !hex || !/^#[0-9a-f]{6}$/i.test(hex) || hex.toLowerCase() === OLD_DEFAULT_HEX) return 'Other';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
  if (sat < 0.12) return light > 0.8 ? 'Whites & creams' : 'Greys & blacks';
  const hue = 60 * (max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4);
  if (hue < 48 && light > 0.78) return 'Whites & creams';
  if (hue < 48 && sat < 0.6 && light < 0.62) return 'Woods & browns';
  if (hue < 38 || hue >= 330) return 'Reds & oranges';
  return hue < 68 ? 'Yellows & golds' : hue < 170 ? 'Greens' : 'Blues & purples';
}
