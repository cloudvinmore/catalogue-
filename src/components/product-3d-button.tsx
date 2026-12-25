'use client';

import dynamic from 'next/dynamic';
import { useState, type ReactNode } from 'react';
import { Rotate3d } from 'lucide-react';
import type { ProductModel } from '@/lib/product-extras-shared';

/** Not in the product page's own download: fetched on the first tap, and the 3D library after it. */
const Product3DModal = dynamic(() => import('@/components/product-3d-modal'), { ssr: false });

export type ShowcaseModel = ProductModel & {
  /** The product's main photo, shown until the model is ready. */
  poster: string | null;
  /** The recorded product dimensions; the model's own size is used without them. */
  dimensions?: string;
  /** The product comes in several colours and the model has one. */
  manyColours?: boolean;
  /** Product code for the optional Showroom Card photo footer (omitted in Present mode). */
  productCode?: string;
  /** Human-readable brand label (VESLA, Wonderwud, General) for Showroom Card photo footer. */
  brandLabel?: string;
  /** Forensic RefTag code ONLY for marked priced views (never set for owner or price-free roles). */
  refCode?: string;
  /** Watermark layer for full-screen Room Camera Studio (marked priced views only; no top-right RefTag collision). */
  roomWatermark?: ReactNode;
  /** Reference and watermark: a modal dialog sits above anything on the page, so it carries its own. */
  overlay?: ReactNode;
};

/** The way into the 3D viewer, on the top left of the photo stage. Only rendered for a product that has a model. */
export function View3DButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      className="glass press-sm icon-strong absolute top-3 left-3 z-20 flex h-11 items-center gap-2 rounded-full pr-4 pl-3.5 text-[13px] font-semibold text-ink shadow-float md:top-4 md:left-4"
    >
      <Rotate3d className="size-[18px]" aria-hidden />
      View in 3D
    </button>
  );
}

/** Holds the open state outside the gallery, which is replaced whenever a colour is picked. */
export function useProduct3D(model: ShowcaseModel | undefined, name: string): { button: ReactNode; modal: ReactNode } {
  const [open, setOpen] = useState(false);
  if (!model) return { button: null, modal: null };
  return {
    button: <View3DButton onOpen={() => setOpen(true)} />,
    modal: open ? <Product3DModal model={model} name={name} onClose={() => setOpen(false)} /> : null,
  };
}
