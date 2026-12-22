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
    REINSTALL: `Please use the link below to register a new phone for *${firm}* on the INDFURN Partner Portal.`,
  }[kind];
  return [
    'Warm greetings from INDFURN.',
    '',
    opening,
    '',
    kind === 'REINSTALL' ? 'Open this on your new phone:' : 'Register on your own phone:',
    link,
    '',
    `${from} will share your verification code separately.`,
    '',
    `This link is valid for one use, until ${expiry.format(new Date(expiresAt))}.`,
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
    '*Welcome to the INDFURN Partner Portal*',
    '',
    name ? `Dear ${name},` : 'Dear Partner,',
    team ? `Your team login for ${firm} has been approved.` : `We are pleased to confirm partner access for ${firm}.`,
    '',
    `Partner ID: *${partnerId}*`,
    `Sign in: ${link}`,
    '',
    '1. Open the link, or the INDFURN app, on the phone you registered.',
    activated ? '2. Sign in with your Partner ID and password.' : '2. Enter your Partner ID to accept the agreement and set your password.',
  ].join('\n');
}
