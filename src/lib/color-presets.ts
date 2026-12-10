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
