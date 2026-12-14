import { INVITE_TOKEN_LENGTH } from '@/lib/dealer/shared';

/*
 * The WhatsApp messages of dealer onboarding (client-safe, plain text). The invite carries the link only: the verification
 * code is passed to these builders by nobody, and is told to the dealer separately.
 */

const expiry = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export type InviteKind = 'OWNER' | 'STAFF' | 'REINSTALL';

export function inviteMessage({ kind, firm, link, expiresAt, from = 'Your INDFURN contact' }: { kind: InviteKind; firm: string; link: string; expiresAt: string; /** Who tells the code. */ from?: string }): string {
  const opening = {
    OWNER: `*${firm}* is invited to the INDFURN Partner Portal.`,
    STAFF: `You are invited to join *${firm}* on the INDFURN Partner Portal.`,
    REINSTALL: `Here is your link to set up a new phone for *${firm}* on the INDFURN Partner Portal.`,
  }[kind];
  return [
    'Warm greetings from INDFURN.',
    '',
    opening,
    '',
    kind === 'REINSTALL' ? 'Open this on your new phone:' : 'Register on your own phone:',
    link,
    '',
    `${from} will share your ${INVITE_TOKEN_LENGTH}-character verification code separately, by call or message.`,
    '',
    `This link works once and expires on ${expiry.format(new Date(expiresAt))}.`,
  ].join('\n');
}

export function approvalMessage({
  name,
  firm,
  partnerId,
  link,
  team = false,
  activated = false,
}: {
  name: string | null;
  firm: string;
  partnerId: string;
  /** The dealer sign-in address. */
  link: string;
  /** A team login rather than the firm's own. */
  team?: boolean;
  /** They have set a password already. */
  activated?: boolean;
}): string {
  return [
    '*Welcome to INDFURN Partner Portal*',
    '',
    name ? `Hello ${name},` : 'Hello,',
    team ? `Your team login for ${firm} is approved.` : `The partner access for ${firm} is approved.`,
    '',
    `Partner ID: *${partnerId}*`,
    `Sign in: ${link}`,
    '',
    '1. Open the link on the same phone you registered with. If you registered inside the INDFURN app, open the app instead.',
    activated ? '2. Sign in with your Partner ID and password.' : '2. Enter your Partner ID to accept the agreement and set your password.',
  ].join('\n');
}
