// What a dealer is accepting, as one text, and the record of accepting it (041). The hash in the record is of exactly
// this text, and the text itself is stored once, so a later wording change never loses what was agreed before.
import 'server-only';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import type { createClient } from '@/lib/supabase/server';
import { ACCEPTANCE_RECORD_NOTE, LEGAL_SUMMARY, PARTNER_AGREEMENT, acceptanceWording, isTeamPartnerId } from './legal-documents';
import { DEALER_TERMS_VERSION } from './shared';

export const AGREEMENT_CHANGED = 'The agreement has changed since this page opened. Reload the page and read it again.';

/**
 * Everything the consent screen binds: the Partner Agreement, the summary, the tick-box sentence and the note under it.
 * The sentence is kept without the firm's name, which the acceptance row itself records.
 */
function agreementText(partnerId: string): string {
  return JSON.stringify({
    version: DEALER_TERMS_VERSION,
    agreement: PARTNER_AGREEMENT,
    summary: LEGAL_SUMMARY,
    consent: acceptanceWording(isTeamPartnerId(partnerId)),
    recordNote: ACCEPTANCE_RECORD_NOTE,
  });
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The consent screen posts this back, so a page left open across a wording change cannot accept the new text unread. */
export const agreementHash = (partnerId: string) => sha256(agreementText(partnerId));

/**
 * Stores the wording (once) and records this dealer's acceptance of it with their own session. Returns false when either
 * write fails; the terms screen then asks again.
 */
export async function recordAcceptance(dealer: Awaited<ReturnType<typeof createClient>>, partnerId: string): Promise<boolean> {
  const body = agreementText(partnerId);
  const hash = sha256(body);
  const { error: textError } = await createAdminClient()
    .from('dealer_terms_documents')
    .upsert({ document_hash: hash, version: DEALER_TERMS_VERSION, body }, { onConflict: 'document_hash', ignoreDuplicates: true });
  if (textError) {
    console.error('[dealer] agreement text', textError.message);
    return false;
  }
  const { error } = await dealer.rpc('dealer_accept_terms', { p_version: DEALER_TERMS_VERSION, p_document_hash: hash });
  if (error) console.error('[dealer] accept terms', error.message);
  return !error;
}
