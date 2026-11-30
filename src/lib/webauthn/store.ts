import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Passkey storage. Uses the service role on purpose: rows are written only AFTER the server verified a WebAuthn
 * response, and challenges are never readable by any browser session (RLS has no policies on webauthn_challenges).
 */

export type Purpose = 'register' | 'authenticate';

export const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
export const fromB64 = (value: string) => new Uint8Array(Buffer.from(value, 'base64url'));

export async function saveChallenge(input: { challenge: string; purpose: Purpose; userId: string | null; rpID: string; origin: string }): Promise<string> {
  const admin = createAdminClient();
  await admin.from('webauthn_challenges').delete().lt('expires_at', new Date().toISOString());
  const { data, error } = await admin
    .from('webauthn_challenges')
    .insert({ challenge: input.challenge, purpose: input.purpose, user_id: input.userId, rp_id: input.rpID, origin: input.origin })
    .select('id')
    .single();
  if (error || !data) throw new Error(error?.message ?? 'Could not save the challenge');
  return data.id as string;
}

export type ChallengeRow = { challenge: string; user_id: string | null; rp_id: string; origin: string };

/** Single use: the row is deleted as it is read, and expired rows are rejected. */
export async function consumeChallenge(id: string, purpose: Purpose): Promise<ChallengeRow | null> {
  const { data } = await createAdminClient()
    .from('webauthn_challenges')
    .delete()
    .eq('id', id)
    .eq('purpose', purpose)
    .gt('expires_at', new Date().toISOString())
    .select('challenge, user_id, rp_id, origin')
    .maybeSingle();
  return (data as ChallengeRow | null) ?? null;
}

export type PasskeyRow = {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: string[];
  device_name: string | null;
  created_at: string;
  last_used_at: string | null;
};

export async function passkeysForUser(userId: string): Promise<PasskeyRow[]> {
  const { data } = await createAdminClient().from('user_passkeys').select('*').eq('user_id', userId);
  return (data ?? []) as PasskeyRow[];
}

export async function passkeyByCredential(credentialId: string): Promise<PasskeyRow | null> {
  const { data } = await createAdminClient().from('user_passkeys').select('*').eq('credential_id', credentialId).maybeSingle();
  return (data as PasskeyRow | null) ?? null;
}
