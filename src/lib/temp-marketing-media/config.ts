/**
 * TEMPORARY Digital Marketing photo-update & tracking sprint tool.
 *
 * Single kill-switch: set NEXT_PUBLIC_TEMP_MARKETING_MEDIA=false (or change the fallback below to `false`)
 * to hide the nav link, return 404 from the route, remove the Products photo-edit button, and refuse all actions.
 * To remove the feature permanently while keeping 100% of uploaded real product photos, see README.md in this folder.
 */
export const TEMP_MARKETING_MEDIA_ENABLED = process.env.NEXT_PUBLIC_TEMP_MARKETING_MEDIA !== 'false';

export const TEMP_MARKETING_MEDIA_ROUTE = '/marketing-media';
