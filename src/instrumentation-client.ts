// Runs in the browser before the app does. Zod 4 normally probes `new Function` to speed up parsing; under our
// Content-Security-Policy that probe is reported as a violation even though it is caught, so tell Zod not to try.
import { z } from 'zod';

z.config({ jitless: true });
