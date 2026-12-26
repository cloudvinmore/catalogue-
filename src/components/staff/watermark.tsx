import type { CSSProperties } from 'react';
import { PhotoMark } from '@/components/staff/photo-mark';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/*
 * Forensic watermark of every internal staff screen except the owner's: "<Staff ID> · <Name> · <Department> · <Date>" repeated on
 * a diagonal, so a leaked screenshot names the login it came from, prices shown or not. Faint enough not to be read while
 * browsing; the owner's "Inspect screenshot" (/admin/employees, /admin/dealers) brings it out. It never takes a touch and screen
 * readers skip it. A deterrent, not a control: someone with developer tools can remove it.
 *
 * Placements. `page` covers the page itself and stays under everything a person works with: the header, the dock, the pinned bars and
 * any element with `above-mark` (buttons, fields, prices, product tiles; globals.css), so the mark runs around a control, never across
 * it. `lightbox` goes in the full-screen photos' overlay slot, because a modal dialog is drawn above everything on the page. `photo` is
 * the mark inside one photo frame, and `.staff-wm-panel` the backdrop of a results panel that hides the page: the same text, read from
 * CSS variables the layout sets once (`staffWatermarkVars`), so cards stay light.
 */
type Who = Pick<SessionProfile, 'employee_code' | 'full_name' | 'department' | 'role'>;

const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function staffWatermarkText(profile: Who, now = new Date()) {
  return [profile.employee_code, profile.full_name, profile.department || ROLE_LABEL[profile.role], day.format(now)].filter(Boolean).join(' · ');
}

/*
 * Rows alternate black and white at the same faint strength: black is the one that survives on paper and light photos, white on
 * dark photos and the lightbox (black on black cannot be recovered by anyone). No outline, so photos stay clean. The page, the
 * lightbox and the photo marks differ only in type size, row spacing and strength.
 */
type TileLook = { size: number; row: number; opacity: number; weight?: number };
const PAGE: TileLook = { size: 14, row: 118, opacity: 0.022, weight: 600 };
const LIGHTBOX: TileLook = { size: 15, row: 110, opacity: 0.03 };
const PHOTO: TileLook = { size: 9, row: 38, opacity: 0.026 };

function tile(text: string, { size, row, opacity, weight = 700 }: TileLook) {
  // Wider than the text, so a long name is never cut where the tile repeats.
  const width = Math.round(text.length * size * 0.587) + size * 6;
  const shift = Math.round(width / 3);
  const line = (x: number, y: number, colour: string) => `<text x="${x}" y="${y}" fill="${colour}" fill-opacity="${opacity}">${escapeXml(text)}</text>`;
  const rows = line(0, row / 2, '#000000') + line(shift, row * 1.5, '#ffffff') + line(shift - width, row * 1.5, '#ffffff');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${row * 2}" font-family="system-ui, sans-serif" font-size="${size}" font-weight="${weight}">${rows}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The tiles that photo marks and results panels read. Set as a style around the header and `<main>`; the owner gets undefined. */
export function staffWatermarkVars(profile: Who | null | undefined, now = new Date()): CSSProperties | undefined {
  if (!profile) return undefined;
  const text = staffWatermarkText(profile, now);
  return { '--staff-wm-photo': tile(text, PHOTO), '--staff-wm-panel': tile(text, PAGE) } as CSSProperties;
}

export function StaffWatermark({ profile, place = 'page' }: { profile: Who; place?: 'page' | 'lightbox' | 'photo' }) {
  if (place === 'photo') return <PhotoMark />;
  const look = place === 'page' ? PAGE : LIGHTBOX;
  return (
    // `page` is one step above plain content. While the idle showcase covers the screen it rises over that (globals.css).
    <div aria-hidden data-staff-wm={place} className={`pointer-events-none inset-0 overflow-hidden select-none ${place === 'page' ? 'fixed z-[1]' : 'absolute'}`}>
      {/* The whole sheet is turned, not each line, so no line is clipped at a tile edge. 200vmax covers any screen at this angle. */}
      <div className="absolute top-1/2 left-1/2 size-[200vmax] -translate-x-1/2 -translate-y-1/2 -rotate-[28deg]" style={{ backgroundImage: tile(staffWatermarkText(profile), look) }} />
    </div>
  );
}
