'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { Rotate3d } from 'lucide-react';
import { modelSizeLabel, modelSizeProblem, type ModelSize } from '@/lib/model-file';
import type { ModelPlacement } from '@/lib/product-extras-shared';

const ModelStage = dynamic(() => import('@/components/product-3d-viewer').then((m) => m.ModelStage), { ssr: false });

/**
 * A small turnable preview for the people who add and approve products, with the size the model will have in a room. A stored model
 * waits for a tap (`waitForTap`), so opening an edit page never downloads it; a file just picked is already on this device.
 */
export function ModelPreview({ src, placement, name, waitForTap }: { src: string; placement: ModelPlacement; name: string; waitForTap: boolean }) {
  const [shown, setShown] = useState(!waitForTap);
  const [size, setSize] = useState<ModelSize | null>(null);
  const problem = size && modelSizeProblem(size);

  if (!shown) {
    return (
      <button
        type="button"
        onClick={() => setShown(true)}
        className="press flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-field border border-line bg-tint text-sm font-semibold text-ink-2 transition-colors hover:text-ink"
      >
        <Rotate3d className="size-6" aria-hidden />
        Show 3D preview
      </button>
    );
  }
  return (
    <>
      <ModelStage
        src={src}
        placement={placement}
        alt={`3D preview of ${name}`}
        touchAction="pan-y"
        spinning={false}
        onSpinStop={() => {}}
        onReady={setSize}
        className="aspect-[4/3] w-full rounded-field border border-line"
      />
      {size ? (
        <p className="text-sm text-ink-2 tabular-nums">
          Size in a room: <span className="font-semibold text-ink">{modelSizeLabel(size)}</span>
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
    </>
  );
}
