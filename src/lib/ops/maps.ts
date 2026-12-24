/** Google Maps on the dealer's address, for whoever drives there. Null without a street address: a town alone leads nowhere useful. */
export function mapsHref(firm: string, address: string | null, city: string | null): string | null {
  const street = address?.trim();
  if (!street) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([firm, street, city?.trim()].filter(Boolean).join(', '))}`;
}
