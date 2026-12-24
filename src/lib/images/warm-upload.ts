'use client';

import { loadCompressor } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';

/**
 * Fetches the photo compressor and the Storage client while the person is still choosing or framing a picture, so the first upload
 * does not wait for them. Call it when a file picker opens. A failure is silent here: the upload itself reports it.
 */
export function warmUploadTools(): void {
  void loadCompressor().catch(() => undefined);
  void getBrowserClient().catch(() => undefined);
}
