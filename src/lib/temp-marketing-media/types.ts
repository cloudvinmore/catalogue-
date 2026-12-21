import type { PublishStatus } from '@/lib/publish';
import type { Brand } from '@/lib/types';

export type TempMediaFlag = 'photo_done' | 'details_pending';

/** Strictly price-free product row for the temporary Digital Marketing media tracker. */
export type TempMediaProductRow = {
  id: string;
  sku: string;
  name: string;
  brand: Brand;
  brandLabel: string;
  categories: string[];
  publishStatus: PublishStatus;
  colours: number;
  photos: number;
  thumb: string | null;
  photoDone: boolean;
  detailsPending: boolean;
  /** Lower-cased searchable text (name, SKU, brand label, categories). */
  key: string;
  updatedAt: string;
};

export type TempMediaLoadResult = {
  items: TempMediaProductRow[];
  /** False when migration 056_temp_marketing_media_tracker.sql has not been applied in Cloud Postgres yet. */
  trackerTableReady: boolean;
};

export type TempMediaPhotoProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  publish_status: PublishStatus;
  variants: {
    id: string;
    variant_sku: string;
    color_name: string;
    color_hex: string | null;
    images: string[];
    is_hero: boolean;
    is_active: boolean;
  }[];
  signedUrls: Record<string, string>;
};
