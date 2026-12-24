'use client';

import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { EASE_ARCH } from '@/components/motion/presets';
import { cn } from '@/lib/utils';
import { PassLanyard, PassSleeve } from './pass-parts';

const MAX_TILT_DEG = 6;
const DRAG_FLIP_THRESHOLD_PX = 8;

const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);

/**
 * Interactive 3D hanging pass:
 *   - Damped pendulum sway from `top center` on initial public card load (skipped for `/account` slot preview & reduced motion)
 *   - Subtle pointer/touch 3D tilt (±6°) + passive `DeviceOrientationEvent` tilt (zero permission popups)
 *   - Live specular PVC glare reflection driven by `--gx` / `--gy`
 *   - Smooth 3D `rotateY(180deg)` flip between Front and Back (fade swap under `prefers-reduced-motion: reduce`)
 */
export function InteractivePass({
  hardware = 'lanyard',
  compact = false,
  sweep = false,
  pendulum = false,
  front,
  back,
  personName,
  onFlip,
}: {
  hardware?: 'lanyard' | 'slot';
  compact?: boolean;
  sweep?: boolean;
  pendulum?: boolean;
  front: React.ReactNode;
  back: React.ReactNode;
  personName: string;
  onFlip?: (toBack: boolean) => void;
}) {
  const prefersReduced = useReducedMotion() === true;
  const [flipped, setFlipped] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);
  const physicsRef = useRef({
    curX: 0,
    curY: 0,
    targetX: 0,
    targetY: 0,
    curGx: 50,
    curGy: 35,
    targetGx: 50,
    targetGy: 35,
    pointerActive: false,
    baseBeta: null as number | null,
    baseGamma: null as number | null,
    raf: 0,
  });

  // Reset CSS transform & glare when reduced motion turns on, and cancel any pending animation frame on unmount.
  useEffect(() => {
    const state = physicsRef.current;
    if (prefersReduced) {
      if (state.raf) {
        cancelAnimationFrame(state.raf);
        state.raf = 0;
      }
      if (tiltRef.current) {
        tiltRef.current.style.transform = '';
        tiltRef.current.style.removeProperty('--gx');
        tiltRef.current.style.removeProperty('--gy');
      }
      return;
    }
    return () => {
      if (state.raf) {
        cancelAnimationFrame(state.raf);
        state.raf = 0;
      }
    };
  }, [prefersReduced]);

  function wakePhysics() {
    if (prefersReduced) return;
    const state = physicsRef.current;
    if (state.raf) return;

    const tick = () => {
      const el = tiltRef.current;
      if (!el) {
        state.raf = 0;
        return;
      }
      state.curX += (state.targetX - state.curX) * 0.16;
      state.curY += (state.targetY - state.curY) * 0.16;
      state.curGx += (state.targetGx - state.curGx) * 0.16;
      state.curGy += (state.targetGy - state.curGy) * 0.16;

      const settled =
        Math.abs(state.targetX - state.curX) < 0.02 &&
        Math.abs(state.targetY - state.curY) < 0.02 &&
        Math.abs(state.targetGx - state.curGx) < 0.1 &&
        Math.abs(state.targetGy - state.curGy) < 0.1;

      if (settled) {
        state.curX = state.targetX;
        state.curY = state.targetY;
        state.curGx = state.targetGx;
        state.curGy = state.targetGy;
      }

      if (Math.abs(state.curX) < 0.01 && Math.abs(state.curY) < 0.01) {
        el.style.transform = '';
      } else {
        el.style.transform = `rotateX(${state.curX.toFixed(2)}deg) rotateY(${state.curY.toFixed(2)}deg)`;
      }
      el.style.setProperty('--gx', `${state.curGx.toFixed(1)}%`);
      el.style.setProperty('--gy', `${state.curGy.toFixed(1)}%`);

      if (settled) {
        state.raf = 0;
      } else {
        state.raf = requestAnimationFrame(tick);
      }
    };

    state.raf = requestAnimationFrame(tick);
  }

  // Passive DeviceOrientation tilt on supported mobile browsers (never calls requestPermission, so zero permission prompts).
  useEffect(() => {
    if (prefersReduced || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    const ctor = window.DeviceOrientationEvent as unknown as { requestPermission?: unknown };
    if (typeof ctor?.requestPermission === 'function') return;

    const onOrientation = (e: DeviceOrientationEvent) => {
      const state = physicsRef.current;
      if (state.pointerActive || e.beta == null || e.gamma == null) return;
      if (state.baseBeta == null || state.baseGamma == null) {
        state.baseBeta = e.beta;
        state.baseGamma = e.gamma;
        return;
      }
      const dx = clamp((e.beta - state.baseBeta) / 24, -1, 1);
      const dy = clamp((e.gamma - state.baseGamma) / 24, -1, 1);
      // Gentle baseline drift so holding the phone in a new posture stays balanced.
      state.baseBeta += (e.beta - state.baseBeta) * 0.012;
      state.baseGamma += (e.gamma - state.baseGamma) * 0.012;

      state.targetX = -dx * MAX_TILT_DEG;
      state.targetY = dy * MAX_TILT_DEG;
      state.targetGx = 50 + dy * 36;
      state.targetGy = 35 + dx * 34;
      wakePhysics();
    };

    window.addEventListener('deviceorientation', onOrientation, { passive: true });
    return () => window.removeEventListener('deviceorientation', onOrientation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefersReduced]);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    pointerDownRef.current = { x: e.clientX, y: e.clientY };
    draggedRef.current = false;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (prefersReduced) return;
    if (pointerDownRef.current) {
      const dist = Math.hypot(e.clientX - pointerDownRef.current.x, e.clientY - pointerDownRef.current.y);
      if (dist > DRAG_FLIP_THRESHOLD_PX) draggedRef.current = true;
    }
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);

    const state = physicsRef.current;
    state.pointerActive = true;
    state.targetX = -ny * MAX_TILT_DEG;
    state.targetY = nx * MAX_TILT_DEG;
    state.targetGx = 50 + nx * 38;
    state.targetGy = 50 + ny * 38;
    wakePhysics();
  }

  function handlePointerReset() {
    pointerDownRef.current = null;
    const state = physicsRef.current;
    state.pointerActive = false;
    state.targetX = 0;
    state.targetY = 0;
    state.targetGx = 50;
    state.targetGy = 35;
    wakePhysics();
  }

  function toggleFlip() {
    const next = !flipped;
    setFlipped(next);
    onFlip?.(next);
  }

  function handleCardTap(e: React.MouseEvent<HTMLElement>) {
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    if ((e.target as HTMLElement).closest('a, button, input, select, textarea, label')) return;
    toggleFlip();
  }

  const cardBody = (
    <article aria-label={`${personName}, employee ID`} onClick={handleCardTap} className="relative cursor-pointer select-none">
      {hardware === 'lanyard' ? <PassLanyard /> : null}

      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => {
          pointerDownRef.current = null;
        }}
        onPointerLeave={handlePointerReset}
        onPointerCancel={handlePointerReset}
        className="pass-perspective relative z-10"
      >
        <div ref={tiltRef} className="pass-preserve-3d will-change-transform">
          {prefersReduced ? (
            <div key={flipped ? 'back' : 'front'} className="fade-in">
              <PassSleeve hardware={hardware} compact={compact} sweep={!flipped && sweep}>
                {flipped ? back : front}
              </PassSleeve>
            </div>
          ) : (
            <div
              className="pass-preserve-3d relative transition-transform duration-[650ms] ease-[var(--ease-arch)]"
              style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
            >
              {/* Front face sets the exact physical dimensions of the PVC holder. */}
              <div
                aria-hidden={flipped}
                inert={flipped || undefined}
                className={cn('pass-face', flipped && 'pointer-events-none')}
                style={{ transform: 'rotateY(0deg)' }}
              >
                <PassSleeve hardware={hardware} compact={compact} sweep={sweep}>
                  {front}
                </PassSleeve>
              </div>

              {/* Back face matches the exact dimensions and flips around Y. */}
              <div
                aria-hidden={!flipped}
                inert={!flipped || undefined}
                className={cn('pass-face absolute inset-0', !flipped && 'pointer-events-none')}
                style={{ transform: 'rotateY(180deg)' }}
              >
                <PassSleeve hardware={hardware} compact={compact} className="h-full" innerClassName="h-full">
                  {back}
                </PassSleeve>
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  );

  const animatedPass =
    pendulum && !prefersReduced ? (
      <m.div
        initial={{ opacity: 0, y: 8, rotateZ: -3.2 }}
        animate={{ opacity: 1, y: 0, rotateZ: [-3.2, 1.8, -0.8, 0] }}
        transition={{
          opacity: { duration: 0.3, ease: EASE_ARCH },
          y: { duration: 0.48, ease: EASE_ARCH },
          rotateZ: {
            duration: 1.1,
            times: [0, 0.38, 0.72, 1],
            ease: [[0.45, 0, 0.55, 1], [0.45, 0, 0.55, 1], EASE_ARCH],
          },
        }}
        style={{ transformOrigin: 'top center' }}
      >
        {cardBody}
      </m.div>
    ) : pendulum ? (
      <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.22, ease: EASE_ARCH }}>
        {cardBody}
      </m.div>
    ) : (
      cardBody
    );

  return (
    <div className={cn('flex flex-col', compact ? 'gap-2.5' : 'gap-3.5')}>
      {animatedPass}
      <div className="flex justify-center">
        <button
          type="button"
          aria-pressed={flipped}
          onClick={toggleFlip}
          className="press-sm inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-line-strong/75 bg-surface/90 px-4 text-[13px] font-semibold text-ink shadow-contact transition-colors hover:bg-tint/60"
        >
          <RotateCw className={cn('size-3.5 text-ink-2 transition-transform duration-300', prefersReduced && 'transition-none', flipped && 'rotate-180')} aria-hidden />
          <span>{flipped ? 'View front' : 'View details'}</span>
        </button>
      </div>
    </div>
  );
}
