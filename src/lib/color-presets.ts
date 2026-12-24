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
