'use client';

import { Share, SquarePlus, Smartphone } from 'lucide-react';
import { useInstallState, type InstallMode } from '@/components/install-app-button';
import { DialogFooterActions, SettingsDialogRow, useSettingsDialog } from '@/components/ui/settings-dialog';

/**
 * "Install <app>": drawn only while this browser can install it (the native prompt, or the iPhone Share guide) and never once the
 * app is already open as an installed app, so the row is never a dead end. The dialog explains and, where the browser has a
 * native prompt, installs from its footer button; on iPhone it shows the two steps.
 */
export function InstallRow({ appName }: { appName: string }) {
  const { mode, install } = useInstallState();
  if (mode !== 'prompt' && mode !== 'ios') return null;
  return (
    <SettingsDialogRow icon={<Smartphone />} label={`Install ${appName}`} value={mode === 'ios' ? 'Add to Home Screen' : 'Open it full screen from your home screen'} title={`Install ${appName}`} size="sm">
      <InstallBody mode={mode} install={install} />
    </SettingsDialogRow>
  );
}

function InstallBody({ mode, install }: { mode: InstallMode; install: () => Promise<void> }) {
  const { formId, close } = useSettingsDialog();
  if (mode === 'ios') {
    return (
      <>
        <ol className="flex flex-col gap-3 text-sm text-ink">
          <li className="flex items-center gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold tabular-nums">1</span>
            <span>
              Tap Share <Share className="mb-0.5 inline size-4" aria-label="(the square with an arrow)" /> in the browser bar
            </span>
          </li>
          <li className="flex items-center gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold tabular-nums">2</span>
            <span>
              Tap Add to Home Screen <SquarePlus className="mb-0.5 inline size-4" aria-hidden />
            </span>
          </li>
        </ol>
        <DialogFooterActions noSubmit cancelLabel="Done" />
      </>
    );
  }
  return (
    <>
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          close();
          void install();
        }}
      >
        <p className="text-sm text-pretty text-ink-2">Open the catalogue from your home screen, full screen, without the browser bar.</p>
        <p className="mt-2 text-xs text-pretty text-muted">{"On Android, choose 'Install', not 'Create shortcut'."}</p>
      </form>
      <DialogFooterActions submitLabel="Install app" />
    </>
  );
}
