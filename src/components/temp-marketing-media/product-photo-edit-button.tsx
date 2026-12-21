'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ImagePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

const TempPhotoEditorSheet = dynamic(
  () => import('./photo-editor-sheet').then((m) => m.TempPhotoEditorSheet),
  { ssr: false },
);

/**
 * TEMPORARY Digital Marketing trigger shown on `/products/[id]` and `/p/[sku]` only when
 * `canUseTempMarketingMedia(viewer.profile)` is true.
 */
export function TempPhotoEditButton({ productId, productName }: { productId: string; productName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setOpen(true)}>
        <ImagePlus aria-hidden />
        Edit / Upload photos
      </Button>
      {open ? (
        <TempPhotoEditorSheet
          productId={productId}
          title={productName}
          onClose={() => setOpen(false)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </>
  );
}
