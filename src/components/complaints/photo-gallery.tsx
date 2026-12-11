'use client';

import { useState } from 'react';
import { ProductLightbox } from '@/components/product-lightbox';

/**
 * Up to three attached photos; a tap opens them full screen. The first signed links are kept for as long as the same files are
 * shown (key it by the paths), so a background refresh does not reload the pictures.
 */
export function PhotoGallery({ urls, alt }: { urls: string[]; alt: string }) {
  const [images] = useState(urls);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className="grid grid-cols-3 gap-2">
        {images.map((src, i) => (
          <li key={src}>
            <button type="button" onClick={() => setOpen(i)} aria-haspopup="dialog" aria-label={`Open ${alt} ${i + 1} of ${images.length}`} data-cursor="zoom" className="press block aspect-square w-full overflow-hidden rounded-field bg-tint">
              <img src={src} alt="" loading="lazy" width={200} height={200} className="size-full object-cover outline-1 -outline-offset-1 outline-black/10" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null ? <ProductLightbox images={images} alt={alt} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
