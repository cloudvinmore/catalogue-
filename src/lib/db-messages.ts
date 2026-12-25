/**
 * The one place a database error becomes words for a person. The original is always written to the server log.
 *
 * Messages the migrations raise on purpose are written for people and pass through; the ones that read like developer text, or
 * use an older word, are reworded here (the SQL stays as it is). Anything Postgres or PostgREST wrote itself is never shown.
 */

export type DbError = { code?: string | null; message: string };

export const SAVE_FAILED = 'Unable to save changes. Check your connection and try again.';
export const NO_PERMISSION = 'You do not have permission for this action.';
export const AWAITING_UPDATE = 'This feature is awaiting a system update. Contact technical support.';
const UNPROCESSABLE = 'Unable to process this request. Please try again.';

/** Codes a migration uses (or Postgres assigns) for a `raise exception` written for the person. */
const RAISED = ['22023', '23505', '42501', 'P0001', 'P0002'];

/** Text Postgres and PostgREST write themselves. */
const ENGINE_TEXT =
  /^(duplicate key|new row (for relation|violates)|permission denied|insert or update on|update or delete on|null value in|invalid input|could not find|(column|relation|function) .+ does not exist)/i;

const CONSTRAINTS: [RegExp, string][] = [
  [/products_sku_code_key/, 'Another product already uses this product code.'],
  [/product_variants_variant_sku_key/, 'One of the colour codes is already used by another product.'],
  [/product_variants_one_hero/, 'Only one colour can be the main colour.'],
  [/products_prices_vs_status/, 'Set a DP and MRP above ₹0 before publishing.'],
];

const REWORDED: [RegExp, string | ((m: RegExpMatchArray) => string)][] = [
  [/^(Not allowed|forbidden)\.?$/i, NO_PERMISSION],
  [/^Bad invite\.?$/, 'Invitation details are incomplete.'],
  [/^Bad catalogue access\.?$/, 'Review the catalogue access settings.'],
  [/^(Bad device|Bad pairing code|Unknown terms|Unknown invite type|Unknown lock mode|Unknown audit action)\.?$/, UNPROCESSABLE],
  [/^(payload must be an array|permissions must be a JSON object|Permission ".*" must be true or false|Unknown permission ".*")\.?$/, UNPROCESSABLE],
  [/(are|is) not in the expected form\.?$/, UNPROCESSABLE],
  [/^manager_id must point at a manager or the owner\.?$/, 'Choose a manager or the owner to report to.'],
  [/^must_change_password can only be changed by the server\.?$/, NO_PERMISSION],
  [/^A product with SKU (.+) already exists\.?$/, (m) => `Product code ${m[1]} is already in use.`],
  [/^Enter a product SKU:/, 'Enter a product code: letters, numbers, dash, dot or underscore.'],
  [/^Enter a colour SKU:/, 'Enter a colour code: letters, numbers, dash, dot or underscore.'],
  [/^(?:Colour|Variant) SKU (.+?) is already used\.?$/, (m) => `Colour code ${m[1]} is already in use.`],
  [/^Variant SKU (.+?) already belongs to another product\.?$/, (m) => `Colour code ${m[1]} belongs to another product.`],
  [/^Variant (.+?) does not belong to product (.+?)\.?$/, 'This colour does not belong to the product.'],
  [/^Too many models selected\.?$/, 'Too many products selected.'],
  [/^No model would be visible to this dealer\. Widen the filter\.?$/, 'No product would be visible to this dealer. Widen the filter.'],
  [/^Team seats are 0 to 20\.?$/, 'Team logins are 0 to 20.'],
  [/^There is no open seat request for this dealer\.?$/, 'There is no open request for more team logins.'],
  [/^All your team logins are taken\. Request more seats\.?$/, 'All team logins are in use. Request more team logins.'],
  [/INDFURN Team accounts/, 'Only the owner can add or change Operations accounts.'],
  [/^Only sales staff and admins can start a visit\.?$/, 'Your account cannot attend customers.'],
  [/^Visit not found\.?$/, 'This customer could not be found. Refresh the page and try again.'],
  [/^This visit has ended\.?$/, 'You are no longer attending this customer.'],
  [/^That visit is no longer yours\.?$/, 'This customer is no longer with you.'],
  [/^(CUSTOMER_LOCKED_OTHER_DEVICE|CUSTOMER_LOCKED):(.*)$/, (m) => (m[1] === 'CUSTOMER_LOCKED' ? `This customer is currently with ${m[2]}.` : m[2])],
  [/^PROMO_SOLD_OUT$/, 'This colour is sold out.'],
  [/^PROMO_INSUFFICIENT_STOCK:(\d+)$/, (m) => (Number(m[1]) <= 0 ? 'This colour is sold out.' : `Only ${m[1]} left in stock.`)],
  [
    /^PROMO_DEALER_EXCEEDS_STOCK:(.*)$/,
    (m) => `Requested quantity${m[1]?.trim() ? ` for ${m[1].trim()}` : ''} exceeds current promotional stock. Lower the quantity or contact your salesperson.`,
  ],
];

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * `fallback` is what the person reads when the error was never meant for them. `context` names the caller in the server log.
 */
export function dbMessage(error: DbError, fallback: string = SAVE_FAILED, context = 'database'): string {
  console.error(`[${context}]`, error.code ?? '', error.message);
  if (error.code === 'PGRST202') return AWAITING_UPDATE;
  const raw = error.message.trim();
  for (const [pattern, text] of CONSTRAINTS) if (pattern.test(raw)) return text;
  if (error.code === '42501' && ENGINE_TEXT.test(raw)) return NO_PERMISSION;
  if (!RAISED.includes(error.code ?? '') || ENGINE_TEXT.test(raw)) return fallback;
  for (const [pattern, text] of REWORDED) {
    const match = raw.match(pattern);
    if (match) return sentence(typeof text === 'string' ? text : text(match));
  }
  return sentence(raw);
}
