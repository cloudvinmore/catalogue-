import type { ModelViewerElement } from '@google/model-viewer';
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

/** The attributes of <model-viewer> this app uses. The element itself is bundled from npm, never loaded from a CDN. */
type ModelViewerAttributes = {
  src?: string;
  alt?: string;
  poster?: string;
  loading?: 'auto' | 'lazy' | 'eager';
  reveal?: 'auto' | 'manual';
  ar?: boolean;
  'ar-modes'?: string;
  'ar-scale'?: 'auto' | 'fixed';
  'ar-placement'?: 'floor' | 'wall';
  'ar-usdz-max-texture-size'?: string;
  'ios-src'?: string;
  'camera-controls'?: boolean;
  'camera-orbit'?: string;
  'touch-action'?: 'pan-y' | 'pan-x' | 'none';
  'disable-pan'?: boolean;
  'disable-tap'?: boolean;
  'interaction-prompt'?: 'auto' | 'none';
  'interpolation-decay'?: string;
  'auto-rotate'?: boolean;
  'auto-rotate-delay'?: string;
  'rotation-per-second'?: string;
  'environment-image'?: string;
  'shadow-intensity'?: string;
  'shadow-softness'?: string;
  'tone-mapping'?: string;
};

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': DetailedHTMLProps<HTMLAttributes<ModelViewerElement>, ModelViewerElement> & ModelViewerAttributes;
    }
  }
}

declare global {
  interface Window {
    /** Read by the library when the first element is created: where it would fetch its optional decoders from. */
    ModelViewerElement?: { dracoDecoderLocation?: string; ktx2TranscoderLocation?: string; lottieLoaderLocation?: string };
  }
}
