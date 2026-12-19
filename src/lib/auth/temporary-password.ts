/**
 * The /change-password door replaces a temporary password WITHOUT the current one, so it is open only while the account
 * still has to change it (`must_change_password`, set by a staff create / reset or the roster import). Pure, client-safe.
 */
export function mayReplaceTemporaryPassword(profile: { mustChangePassword?: boolean } | null | undefined): boolean {
  return profile?.mustChangePassword === true;
}
