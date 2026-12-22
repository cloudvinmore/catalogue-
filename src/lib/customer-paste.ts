// Reads a forwarded WhatsApp message into the Add customer form. Pure and deterministic: nothing is sent anywhere, and
// anything it is not sure of is left out for the person to type.
import { GSTIN_RE } from '@/lib/gst/types';

export type PastedDetails = {
  gstin: string | null;
  /** Something shaped like a GSTIN whose check digit is wrong: shown to the person, never filled in. */
  badGstin: string | null;
  mobile: string | null;
  /** Only when the message labels a second number as WhatsApp. */
  whatsapp: string | null;
  pin: string | null;
  name: string | null;
  business: string | null;
  /** Address lines, with the PIN code at the end. */
  address: string | null;
};

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The official GSTIN check character (mod 36, weights 1 and 2) for the first 14 characters. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = ALPHABET.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return ALPHABET[(36 - (sum % 36)) % 36];
}

export const isValidGstin = (v: string) => GSTIN_RE.test(v) && gstinCheckChar(v) === v[14];

const AS_DIGIT: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8' };
const AS_LETTER: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '8': 'B' };
/** What each position of a GSTIN holds: d digit, a letter, x either. */
const SHAPE = 'ddaaaaaddddaxax';

/** Fixes look-alike characters (O/0, I/1, S/5…) where the position says which one it must be. */
function repairGstin(raw: string): { value: string; fixes: number } {
  let fixes = 0;
  const value = [...raw]
    .map((c, i) => {
      const map = SHAPE[i] === 'd' ? AS_DIGIT : SHAPE[i] === 'a' ? AS_LETTER : null;
      const next = i === 13 && c === '2' ? 'Z' : (map?.[c] ?? c);
      if (next !== c) fixes++;
      return next;
    })
    .join('');
  return { value, fixes };
}

const stateCodeOk = (v: string) => {
  const n = Number(v.slice(0, 2));
  return (n >= 1 && n <= 38) || n === 97 || n === 99;
};

/** 15 letters and digits, possibly broken up with single spaces, hyphens or dots. */
function findGstin(text: string): { gstin: string | null; bad: string | null; span: string | null } {
  const upper = text.toUpperCase();
  const starts = /(?<![A-Z0-9])(?=((?:[A-Z0-9][ \-.]?){14}[A-Z0-9])(?![A-Z0-9]))/g;
  let bad: { value: string; span: string } | null = null;
  for (const m of upper.matchAll(starts)) {
    const span = m[1];
    const raw = span.replace(/[ \-.]/g, '');
    const { value, fixes } = repairGstin(raw);
    if (fixes > 3 || !GSTIN_RE.test(value) || !stateCodeOk(value)) continue;
    // The check character itself may be the misread one (O for 0).
    const check = gstinCheckChar(value);
    const last = value[14];
    if (check === last || AS_DIGIT[last] === check || AS_LETTER[last] === check) return { gstin: value.slice(0, 14) + check, bad: null, span };
    bad ??= { value, span };
  }
  return { gstin: null, bad: bad?.value ?? null, span: bad?.span ?? null };
}

const MOBILE = /(?<![\d+])(?:(?:\+\s?91|91|0)[\s\-.]?)?\(?[6-9](?:[\s\-.()]{0,2}\d){9}(?![\s\-.]?\d)/g;
const asMobile = (v: string) => v.replace(/\D/g, '').slice(-10);
const PIN = /(?<![\d₹])(?<!(?:rs|inr)\.?\s?)([1-9]\d{2}\s?\d{3})(?![\d,])/i;

const WHATSAPP_PREFIX = /^\s*(?:\[[^\]]{4,40}\]|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s*(?:[ap]\.?\s?m\.?)?\s*-)\s*(?:[^:]{1,40}:\s+)?/i;
type LabelKind = 'business' | 'name' | 'address' | 'pin' | 'noise';
const LABELS: [LabelKind, RegExp][] = [
  ['business', /^(?:firm|business|shop|company|concern|party|store)(?:\s*name)?\s*[:=\-–]\s*/i],
  ['name', /^(?:(?:contact|customer|client|owner|proprietor|prop)(?:\s*(?:person|name))?|name|attn)\s*[:=\-–.]\s*/i],
  ['address', /^(?:(?:billing|shipping|delivery)\s+)?(?:address|addr|add|place|location)\s*[:=\-–]\s*/i],
  ['pin', /^(?:pin\s*code|pincode|pin)\s*[:=\-–]?\s*/i],
  ['noise', /^(?:gstin|gst\s*(?:no|number|in)?|mob(?:ile)?(?:\s*(?:no|number))?|ph(?:one)?(?:\s*(?:no|number))?|contact\s*(?:no|number)|whats\s?app(?:\s*(?:no|number))?|wa|cell|tel|e-?mail)\s*[.:=\-–#]*\s*/i],
];

const FIRM = /\b(furnitures?|furnishings?|furn|traders?|trading|agenc(?:y|ies)|enterprises?|interiors?|mart|stores?|homes?|living|decors?|company|& ?co\b|pvt|ltd|llp|associates|industries|woods?|wooden|marketing|distributors?|cent(?:re|er)|gallery|world|palace|emporium|builders?|constructions?|studio|corporation|steels?|plywoods?|hardwares?)\b/i;
const ADDRESS =
  /\b(road|rd|junction|jn|street|nagar|building|bldg|floor|near|opp(?:osite)?|p\.?\s?o|post|dist(?:rict)?|kerala|bazaar|market|bypass|by[- ]?pass|door|house|city|town|lane|cross|complex|tower|arcade|phase)\b|\b(thiruvananthapuram|trivandrum|kollam|pathanamthitta|alappuzha|kottayam|idukki|ernakulam|kochi|cochin|thrissur|palakkad|malappuram|kozhikode|calicut|wayanad|kannur|kasaragod|aluva|perumbavoor|angamaly|muvattupuzha|thodupuzha|changanassery|thiruvalla|manjeri|perinthalmanna|tirur|thalassery|vadakara|kanhangad|payyanur|kothamangalam|chalakudy|irinjalakuda|guruvayur|kunnamkulam|ottapalam|karunagappally|kayamkulam|cherthala|pala|adoor|nedumangad|neyyattinkara|attingal|kalpetta|sulthan bathery)\b|\d+\s*\/\s*\d+/i;
const CHATTER = /\?|\b(hi|hello|dear|sir|madam|please|pls|kindly|send|need|want|require|quotation|quote|price|rate|thanks?|thank you|regards|good (?:morning|evening|afternoon)|ok(?:ay)?|call|interested|details|catalogue|we|you|your|our|my|is|are|for|the)\b/i;
const PERSON = /^(?:(?:mr|mrs|ms|dr|er|ar|sri|smt)\.?\s*)?[\p{L}][\p{L}.' ]{1,48}$/u;

const tidy = (v: string) => v.replace(/\s+/g, ' ').replace(/^[\s,;:.\-–|]+|[\s,;:\-–|]+$/g, '').trim();

export function parseCustomerPaste(input: string): PastedDetails {
  const lines = input
    .slice(0, 3000)
    .split(/\r?\n/)
    .map((l) => l.replace(WHATSAPP_PREFIX, '').replace(/[*_~`]|[\p{Extended_Pictographic}️‍]/gu, ' ').trim())
    .filter(Boolean);

  let gstin: string | null = null;
  let badGstin: string | null = null;
  let pin: string | null = null;
  const numbers: { value: string; whatsapp: boolean }[] = [];
  const labelled: { name?: string; business?: string } = {};
  const firms: string[] = [];
  const people: string[] = [];
  const address: string[] = [];

  for (let line of lines) {
    const found = findGstin(line);
    if (found.span) {
      gstin ??= found.gstin;
      badGstin ??= found.bad;
      const at = line.toUpperCase().indexOf(found.span);
      line = `${line.slice(0, at)} ${line.slice(at + found.span.length)}`;
    }
    const whatsapp = /whats\s?app|\bwa\b/i.test(line);
    line = line.replace(MOBILE, (m) => {
      numbers.push({ value: asMobile(m), whatsapp });
      return ' ';
    });
    line = tidy(line.replace(/\S+@\S+\.\S+|https?:\/\/\S+/g, ' '));

    let label: LabelKind | null = null;
    for (let again = true; again; ) {
      again = false;
      for (const [key, re] of LABELS) {
        if (!re.test(line)) continue;
        line = tidy(line.replace(re, ''));
        if (key !== 'noise') label = key;
        again = true;
      }
    }

    const code = PIN.exec(line);
    if (code && (label === 'pin' || label === 'address' || /pin|kerala|[\p{L}]\s*[-–,]\s*[1-9]\d{2}\s?\d{3}/iu.test(line) || /^[1-9]\d{2}\s?\d{3}$/.test(line) || ADDRESS.test(line))) {
      pin ??= code[1].replace(/\s/g, '');
      line = tidy(line.replace(code[0], ' ').replace(/\b(?:pin\s*code|pincode|pin)\b\s*[:\-–]?/i, ' '));
    }
    // What is left of a label with its number gone ("Mob:", "/", "&") says nothing.
    if (!/\p{L}{2}|\d+\s*\/\s*\d+/u.test(line)) continue;

    if (label === 'name') labelled.name ??= line;
    else if (label === 'business') labelled.business ??= line;
    else if (label === 'address') address.push(line);
    else if (FIRM.test(line) && !CHATTER.test(line)) {
      // "Royal Furniture, Main Road, Aluva": the firm first, the rest is where it is.
      const [first, ...rest] = line.split(',');
      if (FIRM.test(first)) {
        firms.push(tidy(first));
        if (rest.length) address.push(tidy(rest.join(',')));
      } else address.push(line);
    } else if (ADDRESS.test(line) || (address.length > 0 && line.includes(','))) address.push(line);
    else if (!CHATTER.test(line) && PERSON.test(line) && line.split(' ').length <= 4) people.push(line);
  }

  const mobile = (numbers.find((n) => !n.whatsapp) ?? numbers[0])?.value ?? null;
  const whatsapp = numbers.find((n) => n.whatsapp && n.value !== mobile)?.value ?? null;
  const street = tidy(address.join(', ').replace(/,\s*,/g, ','));

  return {
    gstin,
    badGstin: gstin ? null : badGstin,
    mobile,
    whatsapp,
    pin,
    name: (labelled.name ?? people[0])?.slice(0, 100) ?? null,
    business: (labelled.business ?? firms[0])?.slice(0, 150) ?? null,
    address: [street, pin].filter(Boolean).join(street && pin ? ' - ' : '').slice(0, 500) || null,
  };
}
