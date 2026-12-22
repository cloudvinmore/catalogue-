/**
 * Suggested shots of a product's main colour, in slot order. Suggestions only: a label follows the slot, not what is in the
 * picture, and nothing is ever refused, counted on Pending or alerted for a missing one.
 */
export const ANGLES = ['Front', 'Side', 'Back', 'Detail', 'In a room'] as const;

/** A live product wants at least this many photos of its main colour. */
export const ANGLE_TARGET = 3;

export function needsAngles(p: { publish_status: string; is_active: boolean; heroPhotoCount: number }): boolean {
  return p.publish_status === 'PUBLISHED' && p.is_active && p.heroPhotoCount < ANGLE_TARGET;
}
