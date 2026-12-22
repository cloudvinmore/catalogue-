// Pure checks for the "Paste details" parser (no database): npx tsx scripts/check-customer-paste.ts
import assert from 'node:assert/strict';
import { gstinCheckChar, isValidGstin, parseCustomerPaste, type PastedDetails } from '../src/lib/customer-paste';

const make = (first14: string) => first14 + gstinCheckChar(first14);
const KL = make('32AABCH1234A1Z');
const KL2 = make('32BSOPM5678K1Z');
const wrong = KL.slice(0, 14) + (KL[14] === 'A' ? 'B' : 'A');

// A published example GSTIN, so the check digit maths is not only checked against itself.
assert.ok(isValidGstin('27AAPFU0939F1ZV'), 'known GSTIN');
assert.ok(!isValidGstin('27AAPFU0939F1ZW'), 'known GSTIN, wrong check digit');

const cases: [string, string, Partial<PastedDetails>][] = [
  [
    'full forward with WhatsApp prefix',
    `[12/12, 3:45 pm] Anil Sales: *Royal Furniture*\nSuresh Kumar\nMain Road, Perumbavoor\nErnakulam Dist - 683542\nGSTIN: ${KL}\nMob: +91 98470 12345`,
    { gstin: KL, mobile: '9847012345', business: 'Royal Furniture', name: 'Suresh Kumar', address: 'Main Road, Perumbavoor, Ernakulam Dist - 683542', pin: '683542' },
  ],
  ['mobile only', '9847012345', { mobile: '9847012345', gstin: null, name: null, business: null, address: null }],
  ['mobile with chatter', 'Hello sir, please send quotation. My number 0-98470-12345 thanks 🙏', { mobile: '9847012345', name: null, business: null, address: null }],
  ['wrong check digit is not filled', `Kerala Interiors\nGST ${wrong}\n9995551234`, { gstin: null, badGstin: wrong, business: 'Kerala Interiors', mobile: '9995551234' }],
  [
    'spaced, lower-case GSTIN with O for 0 and one-line firm + address',
    `Malabar Home Decor, Near KSRTC Stand, Thrissur 680 001\ngst no: ${KL.slice(0, 2)} ${KL.slice(2, 7).toLowerCase()} ${KL.slice(7, 11)} ${KL.slice(11).toLowerCase()}\nph 94470-55667`,
    { gstin: KL, business: 'Malabar Home Decor', mobile: '9447055667', pin: '680001', address: 'Near KSRTC Stand, Thrissur - 680001' },
  ],
  [
    'labelled lines and a WhatsApp number',
    `Name: Fathima Beevi\nShop name - Crescent Traders\nAddress: 14/220, Court Road, Manjeri\nPincode: 676121\nContact no: 8086012345\nWhatsApp: 7012345678`,
    { name: 'Fathima Beevi', business: 'Crescent Traders', mobile: '8086012345', whatsapp: '7012345678', address: '14/220, Court Road, Manjeri - 676121' },
  ],
  [
    'exported chat lines',
    `12/12/26, 15:45 - +91 98460 11111: Sree Murugan Agencies\n12/12/26, 15:46 - +91 98460 11111: ${KL2.replace('0', 'O')}\n12/12/26, 15:46 - +91 98460 11111: Joseph Mathew 9846022222`,
    { gstin: KL2, business: 'Sree Murugan Agencies', mobile: '9846022222', name: 'Joseph Mathew' },
  ],
  ['a price is not a PIN, a landline is not a mobile', 'Budget Rs 150000\nOffice 0484 2345678', { pin: null, mobile: null }],
  ['nothing useful', 'ok will call you', { mobile: null, gstin: null, name: null, business: null, address: null }],
];

for (const [title, text, expected] of cases) {
  const got = parseCustomerPaste(text);
  for (const [key, value] of Object.entries(expected)) assert.equal(got[key as keyof PastedDetails], value, `${title}: ${key} (got ${JSON.stringify(got)})`);
  console.log('ok', title);
}
console.log(`customer paste: ${cases.length} messages passed`);
