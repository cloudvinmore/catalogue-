'use client';

import { useEffect, useState } from 'react';
import { InstallAppButton } from '@/components/install-app-button';

/**
 * This device and app: whether INDFURN is open as an installed app or in the browser, and (for the people whose app can be
 * installed) the install button. `InstallAppButton` draws nothing once installed or where the browser offers no install, so the card
 * never shows a dead button.
 */
export function DeviceAppCard({ canInstall }: { canInstall: boolean }) {
  // Unknown until mounted: the server cannot tell an installed app from a tab.
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
  }, []);

  return (
    <section aria-labelledby="device-h" className="rounded-card border border-line bg-surface p-5">
      <h2 id="device-h" className="font-semibold">
        This device and app
      </h2>
      <dl className="mt-3 flex min-h-11 items-center justify-between gap-4 text-sm">
        <dt className="text-muted">Open as</dt>
        <dd className="font-semibold text-ink">{installed === null ? ' ' : installed ? 'Installed app' : 'Browser'}</dd>
      </dl>
      {canInstall ? (
        <div className="mt-1 border-t border-line pt-3">
          <InstallAppButton
            label="Install INDFURN Staff app"
            iosLabel="Add to Home Screen"
            caption="Open the catalogue from your home screen, full screen, without the browser bar."
            className="items-start"
          />
        </div>
      ) : null}
    </section>
  );
}
