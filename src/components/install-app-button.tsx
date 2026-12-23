'use client';

import { useEffect, useId, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { IOS_INSTALL_NOTE } from '@/components/device-notes';
import { SETTLE } from '@/components/motion/presets';
import { cn } from '@/lib/utils';

/** Chrome / Edge / Android: the event behind the browser's own install dialog. Not in the DOM typings. */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

declare global {
  interface Window {
    /** Set by the inline script in the root layout when the event fires before React has hydrated. */
    __indfurnInstall?: InstallPromptEvent;
  }
}

export type InstallMode = 'hidden' | 'prompt' | 'ios' | 'android-hint';

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone, iPod and iPad (iPadOS reports itself as a Mac with a touch screen). iOS has no install event: the guide is the way. */
function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isAndroid() {
  return /Android/i.test(navigator.userAgent);
}

/**
 * What this browser can do about installing: 'prompt' (Chrome / Edge / Android: the native dialog), 'ios' (the Share > Add to Home
 * Screen guide) or hidden (already installed, or no way to). Shared by the button and by the /account "Install app" row.
 */
export function useInstallState() {
  const [mode, setMode] = useState<InstallMode>('hidden');
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [android, setAndroid] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    const onAndroid = isAndroid();
    setAndroid(onAndroid);
    if (window.__indfurnInstall) {
      setDeferred(window.__indfurnInstall);
      setMode('prompt');
    } else if (isIos()) {
      setMode('ios');
    } else if (onAndroid) {
      setMode('android-hint');
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      window.__indfurnInstall = e as InstallPromptEvent;
      setDeferred(e as InstallPromptEvent);
      setMode('prompt');
    };
    const onInstalled = () => {
      window.__indfurnInstall = undefined;
      setDeferred(null);
      setMode('hidden');
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    // A prompt event works once; the browser fires a new one later if the app is still not installed.
    window.__indfurnInstall = undefined;
    setDeferred(null);
    setMode(choice?.outcome === 'accepted' || !android ? 'hidden' : 'android-hint');
  }

  return { mode, android, install };
}

/** On an iPhone or iPad in the browser only: the installed app keeps its own sign-in, so it comes first. */
export function IosInstallNote() {
  const { mode } = useInstallState();
  return mode === 'ios' ? <li>{IOS_INSTALL_NOTE}</li> : null;
}

/**
 * One-tap install for the app whose manifest the current page links (staff on /login and /account, owner on /owner/login):
 * - Chrome / Edge / Android: a pill that opens the browser's own install dialog.
 * - iOS: a pill that opens a two-step guide (Share, then Add to Home Screen).
 * Renders nothing when already running as an installed app, when the browser offers no install, and on the server.
 * `variant="card"` wraps the pill in a titled card (the /account page).
 */
export function InstallAppButton({
  label = 'Install app',
  iosLabel = 'Add to Home Screen',
  variant = 'pill',
  title,
  description,
  caption,
  className,
}: {
  label?: string;
  iosLabel?: string;
  variant?: 'pill' | 'card';
  title?: string;
  description?: string;
  /** A line above the pill, drawn only while the pill itself is (pill variant). */
  caption?: string;
  className?: string;
}) {
  const { mode, android, install } = useInstallState();
  const [guideOpen, setGuideOpen] = useState(false);
  const guideId = useId();

  // Without an install button there is nothing to explain: the Android line belongs to that button, the iPhone guide to its own.
  if (mode === 'hidden' || mode === 'android-hint') return null;

  const pill = (
      <button
        type="button"
        onClick={mode === 'prompt' ? install : () => setGuideOpen((v) => !v)}
        aria-expanded={mode === 'ios' ? guideOpen : undefined}
        aria-controls={mode === 'ios' ? guideId : undefined}
        className="press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface/80 px-4 text-[13px] font-semibold text-ink-2 hover:border-line-strong hover:text-ink"
      >
        {mode === 'prompt' ? <Download className="size-4" aria-hidden /> : <SquarePlus className="size-4" aria-hidden />}
        {mode === 'prompt' ? label : iosLabel}
      </button>
    );

  const androidHint = android && mode === 'prompt' ? (
    <p className={cn('text-xs text-pretty text-muted', variant === 'pill' && 'text-center')}>
      Select Install, not Create shortcut.
    </p>
  ) : null;

  const guide = (
    <AnimatePresence initial={false}>
    {mode === 'ios' && guideOpen ? (
      <m.div
        key="ios-guide"
        id={guideId}
        initial={{ opacity: 0, y: -6, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -4, transition: { duration: 0.16 } }}
        transition={SETTLE}
        className="relative w-full max-w-xs origin-top rounded-card border border-line bg-surface p-4 pr-12 text-left text-sm text-ink shadow-float"
      >
        <button type="button" onClick={() => setGuideOpen(false)} aria-label="Close" className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink">
          <X className="size-4" />
        </button>
        <ol className="flex flex-col gap-2.5">
          <li className="flex items-center gap-2.5">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold tabular-nums">1</span>
            <span>
              Tap Share <Share className="mb-0.5 inline size-4" aria-label="(the square with an arrow)" /> in the browser bar
            </span>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold tabular-nums">2</span>
            <span>Tap Add to Home Screen</span>
          </li>
        </ol>
      </m.div>
    ) : null}
    </AnimatePresence>
  );

  if (variant === 'card') {
    return (
      <section className={cn('flex flex-col gap-4 rounded-card border border-line bg-surface p-5', className)} aria-label={title ?? label}>
        <div>
          {title ? <h2 className="text-[15px] font-semibold">{title}</h2> : null}
          {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
        </div>
        <div className="flex flex-col items-start gap-3">
          {pill}
          {guide}
          {androidHint}
        </div>
      </section>
    );
  }

  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      {caption ? <p className="text-sm text-pretty text-muted">{caption}</p> : null}
      {pill}
      {guide}
      {androidHint}
    </div>
  );
}
