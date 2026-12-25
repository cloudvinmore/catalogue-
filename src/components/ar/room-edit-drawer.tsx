'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Sun,
  X,
} from 'lucide-react';
import {
  clampBrightness,
  clampShadow,
  clampTiltDeg,
  DEFAULT_SCALE,
  DEFAULT_TILT_DEG,
  MAX_BRIGHTNESS,
  MAX_SCALE,
  MAX_SHADOW,
  MAX_TILT_DEG,
  MIN_BRIGHTNESS,
  MIN_SCALE,
  MIN_SHADOW,
  MIN_TILT_DEG,
  nudgeRoomPosition,
  stepRoomScale,
  wrapAngleDeg,
  type MoveDirection,
  type RoomTransform,
} from '@/lib/ar/room-studio-math';
import { cn } from '@/lib/utils';

type EditTab = 'size-move' | 'rotate-angle' | 'light-shadow';

const TABS: { id: EditTab; label: string; shortLabel: string }[] = [
  { id: 'size-move', label: 'Size & Move', shortLabel: 'Size & Move' },
  { id: 'rotate-angle', label: 'Rotate & Angle', shortLabel: 'Rotate' },
  { id: 'light-shadow', label: 'Light & Shadow', shortLabel: 'Lighting' },
];

type RoomEditDrawerProps = {
  transform: RoomTransform;
  onChange: (updater: (prev: RoomTransform) => RoomTransform) => void;
  onClose: () => void;
};

/**
 * Compact, translucent bottom Edit Drawer that keeps >= 65% of the live room + 3D furniture visible above it.
 * All interactive controls maintain >= 44x44px hit areas and tabular numeric readouts.
 */
export function RoomEditDrawer({ transform, onChange, onClose }: RoomEditDrawerProps) {
  const [tab, setTab] = useState<EditTab>('size-move');
  const baseId = useId();
  const holdDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopHold = () => {
    if (holdDelayRef.current) {
      clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  };

  useEffect(() => () => stopHold(), []);

  /** Supports both crisp single tap and smooth press-and-hold glide for 4-way movement. */
  const startHoldMove = (dir: MoveDirection) => {
    stopHold();
    onChange((prev) => nudgeRoomPosition(prev, dir, 0.025));
    holdDelayRef.current = setTimeout(() => {
      holdIntervalRef.current = setInterval(() => {
        onChange((prev) => nudgeRoomPosition(prev, dir, 0.016));
      }, 40);
    }, 220);
  };

  /** Supports both crisp single tap and press-and-hold fine stepping for Size - / +. */
  const startHoldScale = (delta: number) => {
    stopHold();
    onChange((prev) => ({ ...prev, scale: stepRoomScale(prev.scale, delta) }));
    holdDelayRef.current = setTimeout(() => {
      holdIntervalRef.current = setInterval(() => {
        onChange((prev) => ({ ...prev, scale: stepRoomScale(prev.scale, delta * 0.6) }));
      }, 65);
    }, 260);
  };

  const scalePct = Math.round(transform.scale * 100);
  const rotDeg = Math.round(transform.rotationDeg);
  const tiltDeg = Math.round(transform.tiltDeg);
  const brightnessPct = Math.round(transform.brightness * 100);
  const shadowPct = Math.round(transform.shadow * 100);

  const iconBtn =
    'press-sm flex size-11 shrink-0 items-center justify-center rounded-field border border-on-scrim/16 bg-on-scrim/10 text-on-scrim transition-colors hover:bg-on-scrim/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim';
  const pillBtn =
    'press-sm inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-field border border-on-scrim/16 bg-on-scrim/10 px-3 text-[13px] font-semibold text-on-scrim transition-colors hover:bg-on-scrim/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim';

  return (
    <section
      aria-label="Edit furniture"
      onPointerDown={(e) => e.stopPropagation()}
      className="fade-in pointer-events-auto absolute inset-x-0 bottom-0 z-30 mx-auto w-full max-w-xl rounded-t-gallery border-t border-x border-on-scrim/16 bg-scrim/86 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] text-on-scrim shadow-[0_-12px_36px_-10px_color-mix(in_srgb,var(--scrim)_65%,transparent)] backdrop-blur-xl"
    >
      {/* Compact tab bar + Done button */}
      <div className="mb-3 flex items-center gap-2">
        <div
          role="tablist"
          aria-label="Edit categories"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-panel bg-on-scrim/10 p-1"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`${baseId}-tab-${t.id}`}
                aria-selected={active}
                aria-controls={`${baseId}-panel-${t.id}`}
                onClick={() => setTab(t.id)}
                className={cn(
                  'press-sm min-h-10 min-w-0 flex-1 whitespace-nowrap rounded-field px-2 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-on-scrim sm:text-[13px]',
                  active ? 'bg-on-scrim text-scrim' : 'text-on-scrim/80 hover:text-on-scrim',
                )}
              >
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close edit controls"
          className="press-sm flex size-11 shrink-0 items-center justify-center rounded-full border border-on-scrim/16 bg-on-scrim/10 text-on-scrim transition-colors hover:bg-on-scrim/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {/* Tab 1: Size & Move */}
      {tab === 'size-move' ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-size-move`}
          aria-labelledby={`${baseId}-tab-size-move`}
          className="flex flex-col gap-3"
        >
          {/* Size row */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <label htmlFor={`${baseId}-size`} className="font-medium text-on-scrim/85">
                Size
              </label>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-on-scrim tabular-nums">{scalePct}%</span>
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, scale: DEFAULT_SCALE }))}
                  className="hit-44 rounded-full border border-on-scrim/20 px-2.5 py-1 text-[12px] font-semibold text-on-scrim/90 transition-colors hover:bg-on-scrim/15 focus-visible:outline-2 focus-visible:outline-on-scrim"
                >
                  Reset 100%
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease size"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startHoldScale(-0.05);
                }}
                onPointerUp={stopHold}
                onPointerLeave={stopHold}
                onPointerCancel={stopHold}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onChange((prev) => ({ ...prev, scale: stepRoomScale(prev.scale, -0.05) }));
                  }
                }}
                className={iconBtn}
              >
                <Minus className="size-4" aria-hidden />
              </button>
              <input
                id={`${baseId}-size`}
                type="range"
                min={Math.round(MIN_SCALE * 100)}
                max={Math.round(MAX_SCALE * 100)}
                step={1}
                value={scalePct}
                onChange={(e) => {
                  const next = Number(e.target.value) / 100;
                  onChange((prev) => ({ ...prev, scale: stepRoomScale(next, 0) }));
                }}
                className="studio-range h-11 min-w-0 flex-1"
              />
              <button
                type="button"
                aria-label="Increase size"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startHoldScale(0.05);
                }}
                onPointerUp={stopHold}
                onPointerLeave={stopHold}
                onPointerCancel={stopHold}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onChange((prev) => ({ ...prev, scale: stepRoomScale(prev.scale, 0.05) }));
                  }
                }}
                className={iconBtn}
              >
                <Plus className="size-4" aria-hidden />
              </button>
            </div>
          </div>

          {/* 4-Way Precision Move Pad + Center */}
          <div className="flex items-center justify-between gap-2 border-t border-on-scrim/12 pt-2.5">
            <span className="text-[13px] font-medium text-on-scrim/85">Move</span>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { dir: 'left', label: 'Move left', Icon: ArrowLeft },
                  { dir: 'up', label: 'Move up', Icon: ArrowUp },
                  { dir: 'down', label: 'Move down', Icon: ArrowDown },
                  { dir: 'right', label: 'Move right', Icon: ArrowRight },
                ] as const
              ).map(({ dir, label, Icon }) => (
                <button
                  key={dir}
                  type="button"
                  aria-label={label}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    startHoldMove(dir);
                  }}
                  onPointerUp={stopHold}
                  onPointerLeave={stopHold}
                  onPointerCancel={stopHold}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onChange((prev) => nudgeRoomPosition(prev, dir, 0.025));
                    }
                  }}
                  className={iconBtn}
                >
                  <Icon className="size-4" aria-hidden />
                </button>
              ))}
              <button
                type="button"
                onClick={() => onChange((prev) => ({ ...prev, x: 0, y: 0 }))}
                className={pillBtn}
              >
                <Crosshair className="size-4" aria-hidden />
                Center
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Tab 2: Rotate & Angle */}
      {tab === 'rotate-angle' ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-rotate-angle`}
          aria-labelledby={`${baseId}-tab-rotate-angle`}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <label htmlFor={`${baseId}-rotate`} className="font-medium text-on-scrim/85">
                Rotate
              </label>
              <span className="font-semibold text-on-scrim tabular-nums">{rotDeg}°</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Rotate left 45 degrees"
                onClick={() => onChange((prev) => ({ ...prev, rotationDeg: wrapAngleDeg(prev.rotationDeg - 45) }))}
                className={pillBtn}
              >
                <RotateCcw className="size-4" aria-hidden />
                −45°
              </button>
              <input
                id={`${baseId}-rotate`}
                type="range"
                min={0}
                max={359}
                step={1}
                value={rotDeg}
                onChange={(e) => onChange((prev) => ({ ...prev, rotationDeg: wrapAngleDeg(Number(e.target.value)) }))}
                className="studio-range h-11 min-w-0 flex-1"
              />
              <button
                type="button"
                aria-label="Rotate right 45 degrees"
                onClick={() => onChange((prev) => ({ ...prev, rotationDeg: wrapAngleDeg(prev.rotationDeg + 45) }))}
                className={pillBtn}
              >
                +45°
                <RotateCw className="size-4" aria-hidden />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1 border-t border-on-scrim/12 pt-2.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <label htmlFor={`${baseId}-tilt`} className="font-medium text-on-scrim/85">
                Floor angle
              </label>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-on-scrim tabular-nums">
                  {tiltDeg > 0 ? `+${tiltDeg}°` : `${tiltDeg}°`}
                </span>
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, tiltDeg: DEFAULT_TILT_DEG }))}
                  className="hit-44 rounded-full border border-on-scrim/20 px-2.5 py-1 text-[12px] font-semibold text-on-scrim/90 transition-colors hover:bg-on-scrim/15 focus-visible:outline-2 focus-visible:outline-on-scrim"
                >
                  Level
                </button>
              </div>
            </div>
            <input
              id={`${baseId}-tilt`}
              type="range"
              min={MIN_TILT_DEG}
              max={MAX_TILT_DEG}
              step={1}
              value={tiltDeg}
              onChange={(e) => onChange((prev) => ({ ...prev, tiltDeg: clampTiltDeg(Number(e.target.value)) }))}
              className="studio-range h-11 w-full"
            />
          </div>
        </div>
      ) : null}

      {/* Tab 3: Light & Shadow */}
      {tab === 'light-shadow' ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-light-shadow`}
          aria-labelledby={`${baseId}-tab-light-shadow`}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <label htmlFor={`${baseId}-brightness`} className="flex items-center gap-1.5 font-medium text-on-scrim/85">
                <Sun className="size-4" aria-hidden />
                Brightness
              </label>
              <span className="font-semibold text-on-scrim tabular-nums">{brightnessPct}%</span>
            </div>
            <input
              id={`${baseId}-brightness`}
              type="range"
              min={Math.round(MIN_BRIGHTNESS * 100)}
              max={Math.round(MAX_BRIGHTNESS * 100)}
              step={1}
              value={brightnessPct}
              onChange={(e) => onChange((prev) => ({ ...prev, brightness: clampBrightness(Number(e.target.value) / 100) }))}
              className="studio-range h-11 w-full"
            />
          </div>

          <div className="flex flex-col gap-1 border-t border-on-scrim/12 pt-2.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <label htmlFor={`${baseId}-shadow`} className="font-medium text-on-scrim/85">
                Ground shadow
              </label>
              <span className="font-semibold text-on-scrim tabular-nums">{shadowPct}%</span>
            </div>
            <input
              id={`${baseId}-shadow`}
              type="range"
              min={Math.round(MIN_SHADOW * 100)}
              max={Math.round(MAX_SHADOW * 100)}
              step={1}
              value={shadowPct}
              onChange={(e) => onChange((prev) => ({ ...prev, shadow: clampShadow(Number(e.target.value) / 100) }))}
              className="studio-range h-11 w-full"
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
