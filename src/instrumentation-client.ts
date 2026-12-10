// Runs in the browser before the app does. Zod 4 normally probes `new Function` to speed up parsing; under our
// Content-Security-Policy that probe is reported as a violation even though it is caught, so tell Zod not to try.
import { z } from 'zod';
import { trackBackHistory } from '@/lib/back-history';
import { startNavProgress } from '@/lib/nav-progress';

z.config({ jitless: true });
trackBackHistory();

// Next calls this the moment a link, router.push or router.replace starts, before the server answers.
export function onRouterTransitionStart(href: string) {
  startNavProgress(href);
}
