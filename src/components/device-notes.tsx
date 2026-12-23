import { ShieldAlert } from 'lucide-react';

/** One wording for the iPhone / iPad rule, on /login and /admin/devices. */
export const IOS_INSTALL_NOTE = 'On an iPhone or iPad, add this app to the Home Screen first, then sign in from its icon.';

/** On a sign-in door after the single-device lock ended a session (`?device=blocked`). */
export function DeviceBlockedNote({ owner = false, resetBy = 'your manager' }: { owner?: boolean; resetBy?: string }) {
  return (
    <div role="alert" className="mb-4 flex items-start gap-2.5 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
      <p>
        You were signed out because this device is no longer registered for your account.{' '}
        {owner ? 'Sign in again. If access is still refused, contact technical support.' : `Sign in again. If access is still refused, contact ${resetBy}.`}
      </p>
    </div>
  );
}
