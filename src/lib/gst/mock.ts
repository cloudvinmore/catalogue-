// Deterministic GST mock (GST_MOCK_MODE=true). Pure: no server-only imports, so the dev seed script can use it too.
import { lastTwelvePeriods, rateGstHealth, type FilingState, type GstProfile, type GstStatus, type MonthFiling } from './types';

const NAMES = [
  ['Malabar Furnishings Private Limited', 'Malabar Furnishings'],
  ['Kerala Interiors and Décor LLP', 'Kerala Interiors'],
  ['Sree Murugan Furniture Traders', 'Sree Murugan Furniture'],
  ['Coastal Home Living Private Limited', 'Coastal Home Living'],
  ['Travancore Wood Works', 'Travancore Wood Works'],
];
const CITIES = ['Kochi, Ernakulam', 'Thrissur', 'Kozhikode', 'Thiruvananthapuram', 'Kannur', 'Palakkad'];

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Patterns: GSTIN containing RISK -> suspended with 4 missed months; containing CAUT -> late/missed returns; otherwise healthy. */
export function mockGstProfile(gstin: string, now = new Date()): GstProfile {
  const periods = lastTwelvePeriods(now);
  const h = hash(gstin);
  const risk = gstin.includes('RISK');
  const caution = gstin.includes('CAUT');
  const status: GstStatus = risk ? 'Suspended' : 'Active';

  const filings: MonthFiling[] = periods.map((period) => ({ period, gstr1: 'ON_TIME', gstr3b: 'ON_TIME' }));
  const set = (i: number, g1: FilingState, g3: FilingState) => {
    filings[i] = { period: filings[i].period, gstr1: g1, gstr3b: g3 };
  };
  if (risk) {
    for (let i = 8; i < 12; i++) set(i, 'MISSED', 'MISSED');
    set(5, 'ON_TIME', 'LATE');
  } else if (caution) {
    set(3, 'ON_TIME', 'LATE');
    set(7, 'LATE', 'LATE');
    set(10, 'ON_TIME', 'MISSED');
  }

  const [legal, trade] = NAMES[h % NAMES.length];
  const city = CITIES[(h >>> 4) % CITIES.length];
  return {
    gstin,
    legalName: legal,
    tradeName: trade,
    status,
    address: `${10 + (h % 80)}/${1 + ((h >>> 8) % 9)}, Main Road, ${city}, Kerala ${680000 + (h % 9000)}`,
    stateCode: gstin.slice(0, 2),
    filings,
    health: rateGstHealth(status, filings),
  };
}
