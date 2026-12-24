'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { Lock } from 'lucide-react';
import { discardUploads } from '@/app/(internal)/admin/products/actions';
import { VariantImages } from '@/app/(internal)/admin/products/variant-images';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import type { CompareVariant } from '@/components/products/product-photo-editor';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { ErrorNotice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { runSafeAction } from '@/lib/net-action';
import { loadTempMediaProductPhotos, saveTempMediaProductPhotos } from '@/lib/temp-marketing-media/actions';
import type { TempMediaPhotoProduct } from '@/lib/temp-marketing-media/types';

/**
 * Responsive dialog wrapping `VariantImages` (which opens the existing `ProductPhotoEditor` studio for crop, fit,
 * rotate, flip, straighten, adjust, and WebP compression). Saves directly through `saveProductPhotos` so every
 * uploaded image persists in real `product-images` storage and `product_variants.images`.
 */
export function TempPhotoEditorSheet({
  productId,
  title,
  onClose,
  onSaved,
}: {
  productId: string | null;
  title: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [product, setProduct] = useState<TempMediaPhotoProduct | null>(null);
  const [images, setImages] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, startSave] = useTransition();
  const uploadedRef = useRef<string[]>([]);
  const savedRef = useRef(false);
  const sessionPreviewsRef = useRef<Record<string, string>>({});
  const pendingHeroUrlsRef = useRef<Record<string, string>>({});
  const imagesRef = useRef<Record<string, string[]>>({});
  const productRef = useRef<TempMediaPhotoProduct | null>(null);
  const formId = useId();

  useEffect(() => {
    productRef.current = product;
  }, [product]);
  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  const onPreviewUrl = useCallback((path: string, url: string) => {
    sessionPreviewsRef.current[path] = url;
  }, []);
  const setVariantImages = useCallback((variantId: string, next: string[]) => {
    imagesRef.current = { ...imagesRef.current, [variantId]: next };
    setImages((cur) => ({ ...cur, [variantId]: next }));
  }, []);
  const getCompareVariants = useCallback((excludeId: string): CompareVariant[] => {
    const prod = productRef.current;
    if (!prod) return [];
    const currentImages = imagesRef.current;
    const siblings: Array<CompareVariant & { hero: boolean }> = [];
    for (let i = 0; i < prod.variants.length; i++) {
      const v = prod.variants[i];
      if (v.id === excludeId) continue;
      const firstPath = (currentImages[v.id] ?? v.images)?.[0];
      const previewUrl =
        (firstPath ? (sessionPreviewsRef.current[firstPath] ?? prod.signedUrls[firstPath]) : undefined) ??
        pendingHeroUrlsRef.current[v.id];
      if (!previewUrl) continue;
      siblings.push({
        id: v.id,
        label: v.color_name?.trim() || v.variant_sku?.trim() || `Colour ${i + 1}`,
        colorHex: v.color_hex || null,
        previewUrl,
        hero: !!v.is_hero,
      });
    }
    siblings.sort((a, b) => Number(b.hero) - Number(a.hero));
    return siblings.map(({ id, label, colorHex, previewUrl }) => ({ id, label, colorHex, previewUrl }));
  }, []);

  useEffect(() => {
    if (!productId) {
      setProduct(null);
      productRef.current = null;
      imagesRef.current = {};
      sessionPreviewsRef.current = {};
      pendingHeroUrlsRef.current = {};
      setLoadError(null);
      setSaveError(null);
      setLoading(false);
      uploadedRef.current = [];
      savedRef.current = false;
      return;
    }

    let alive = true;
    savedRef.current = false;
    uploadedRef.current = [];
    sessionPreviewsRef.current = {};
    pendingHeroUrlsRef.current = {};
    imagesRef.current = {};
    productRef.current = null;
    setProduct(null);
    setLoadError(null);
    setSaveError(null);
    setLoading(true);

    runSafeAction(() => loadTempMediaProductPhotos(productId)).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.ok) {
        setLoadError(res.error);
        return;
      }
      const nextImages = Object.fromEntries(res.data.product.variants.map((v) => [v.id, v.images]));
      productRef.current = res.data.product;
      imagesRef.current = nextImages;
      setProduct(res.data.product);
      setImages(nextImages);
    });

    return () => {
      alive = false;
    };
  }, [productId, reloadKey]);

  const handleClose = useCallback(() => {
    if (pending) return;
    if (!savedRef.current && uploadedRef.current.length > 0) {
      const orphaned = uploadedRef.current;
      uploadedRef.current = [];
      void discardUploads(orphaned);
    }
    onClose();
  }, [pending, onClose]);

  const approvalLocked = product?.publish_status === 'PENDING_APPROVAL' || product?.publish_status === 'REJECTED';

  const hasChanges = Boolean(
    product &&
      product.variants.some((v) => {
        const next = images[v.id] ?? [];
        return next.length !== v.images.length || next.some((path, idx) => path !== v.images[idx]);
      }),
  );

  function save() {
    if (!product || approvalLocked || pending) return;
    setSaveError(null);
    startSave(async () => {
      const res = await runSafeAction(() =>
        saveTempMediaProductPhotos({
          id: product.id,
          variants: product.variants.map((v) => ({
            id: v.id,
            images: images[v.id] ?? [],
            is_hero: v.is_hero,
          })),
        }),
      );
      if (!res.ok) {
        setSaveError(res.error);
        return;
      }
      savedRef.current = true;
      uploadedRef.current = [];
      showFlash('Photos saved');
      onSaved();
      onClose();
    });
  }

  const note = product
    ? `${formatBrandLabel(product.brand)} · ${product.sku_code} · ${product.variants.length} ${product.variants.length === 1 ? 'colour' : 'colours'}`
    : undefined;

  return (
    <FloatingDialog
      open={productId !== null}
      onClose={handleClose}
      title={title}
      note={note}
      size="lg"
      mobileFullScreen
      busy={pending}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="outline" onClick={handleClose} disabled={pending}>
            Cancel
          </Button>
          {!approvalLocked ? (
            <Button type="submit" form={formId} disabled={pending || !product || loading || !hasChanges}>
              {pending ? 'Saving…' : 'Save photos'}
            </Button>
          ) : null}
        </DialogActions>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="flex flex-col gap-5"
      >
        {saveError ? <Alert tone="error">{saveError}</Alert> : null}

        {loading ? (
          <div className="flex flex-col gap-4" aria-label="Loading product photos">
            <Skeleton className="h-5 w-36 rounded-tag" />
            <div className="flex gap-2.5">
              <Skeleton className="size-32 rounded-field" />
              <Skeleton className="size-32 rounded-field" />
            </div>
            <Skeleton className="h-5 w-28 rounded-tag" />
            <div className="flex gap-2.5">
              <Skeleton className="size-32 rounded-field" />
            </div>
          </div>
        ) : loadError ? (
          <ErrorNotice title="Unable to load product photos" onRetry={() => setReloadKey((k) => k + 1)}>
            {loadError}
          </ErrorNotice>
        ) : product ? (
          approvalLocked ? (
            <Alert tone="info" className="flex items-start gap-2.5">
              <Lock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
              <span>
                {product.publish_status === 'PENDING_APPROVAL'
                  ? 'This product is waiting for Manager approval, so photos cannot be edited directly right now.'
                  : 'This product was rejected. Update and resubmit it from Products before editing photos.'}
              </span>
            </Alert>
          ) : product.variants.length === 0 ? (
            <Alert tone="info">This product has no active colours yet. Add a colour in Products before uploading photos.</Alert>
          ) : (
            product.variants.map((v) => {
              const count = (images[v.id] ?? []).length;
              return (
                <section key={v.id} className="flex flex-col gap-2.5 border-b border-line pb-4 last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden
                        className="size-3.5 shrink-0 rounded-full ring-1 ring-black/15 ring-inset"
                        style={{ background: swatchBackground(v.color_hex, v.color_name) }}
                      />
                      <h3 className="truncate text-sm font-semibold text-ink">{v.color_name || v.variant_sku}</h3>
                      <span className="hidden truncate font-mono text-xs text-muted sm:inline">{v.variant_sku}</span>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-muted tabular-nums">
                      {count} {count === 1 ? 'photo' : 'photos'}
                    </span>
                  </div>
                  <VariantImages
                    paths={images[v.id] ?? []}
                    isHero={v.id === (product.variants.find((x) => x.is_hero) ?? product.variants[0]).id}
                    onChange={(next) => setVariantImages(v.id, next)}
                    signedUrls={product.signedUrls}
                    skuCode={product.sku_code}
                    variantSku={v.variant_sku}
                    watermarkText={null}
                    onUploaded={(path) => {
                      uploadedRef.current.push(path);
                    }}
                    onPreviewUrl={onPreviewUrl}
                    onPendingHeroUrl={(url) => {
                      if (url) pendingHeroUrlsRef.current[v.id] = url;
                      else delete pendingHeroUrlsRef.current[v.id];
                    }}
                    getCompareVariants={() => getCompareVariants(v.id)}
                  />
                </section>
              );
            })
          )
        ) : null}
      </form>
    </FloatingDialog>
  );
}
