// How a quantity splits into full cartons and loose pieces. No prices here: the dealer cart and its WhatsApp text use this.

/** Null where there is no carton to split by. */
export function cartonSplit(qty: number, packQty: number | null | undefined): { boxes: number; loose: number } | null {
  if (!packQty || packQty < 2 || !(qty > 0)) return null;
  return { boxes: Math.floor(qty / packQty), loose: qty % packQty };
}

/** "1 full carton (6) + 2 loose pcs", or "2 loose pcs (carton of 6)" under one carton. Null when nothing is loose. */
export function cartonLabel(qty: number, packQty: number | null | undefined): string | null {
  const split = cartonSplit(qty, packQty);
  if (!split || split.loose === 0) return null;
  const loose = `${split.loose} loose ${split.loose === 1 ? 'pc' : 'pcs'}`;
  if (split.boxes === 0) return `${loose} (carton of ${packQty})`;
  return `${split.boxes} full ${split.boxes === 1 ? 'carton' : 'cartons'} (${packQty}) + ${loose}`;
}
