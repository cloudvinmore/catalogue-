// The town at the end of a typed address. Customers have no town column, so it is only shown when the address clearly ends in one.
const REGION =
  /^(india|andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|jharkhand|karnataka|kerala|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil ?nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal|delhi|puducherry|kl|tn|ka)$/i;
/** Words that mark a street, a building or a landmark rather than a town. */
const NOT_A_TOWN = /\b(road|rd|street|st|lane|building|bldg|floor|junction|jn|near|opp|opposite|complex|tower|towers|house|shop|estate|cross|bypass|highway|nh|mc|po|post|plot|door|no|ward|block|market|mall|arcade|centre|center|furniture|furnishings|interiors|traders|agencies|company|co|ltd|pvt|llp)\b/i;

export function townOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address
    .split(/[,\n;]+/)
    .map((p) =>
      p
        .replace(/\b(pin|pincode)\b\.?:?/gi, ' ')
        .replace(/\b\d{3}\s?\d{3}\b/g, ' ')
        .replace(/\b(dist|district)\b\.?/gi, ' ')
        .replace(/^[\s.\-–:]+|[\s.\-–:]+$/g, '')
        .replace(/\s+/g, ' '),
    )
    .filter(Boolean);
  while (parts.length && REGION.test(parts[parts.length - 1])) parts.pop();
  const last = parts[parts.length - 1]?.replace(/\s+(kerala|tamil ?nadu|karnataka|india)$/i, '');
  if (!last || !/^\p{L}[\p{L}\p{M} .'-]{2,23}$/u.test(last) || last.split(' ').length > 3 || NOT_A_TOWN.test(last)) return null;
  return last === last.toUpperCase() ? last.toLowerCase().replace(/(^|[\s.-])\p{L}/gu, (c) => c.toUpperCase()) : last;
}
