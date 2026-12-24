import { z } from 'zod';
import { OWNER_SCOPES, REQUEST_SCOPES } from '@/lib/mcp/scopes';

const note = z.string().trim().max(300, 'Keep it under 300 characters');

/** The owner's own key, checked in the browser and again by the action. */
export const accessKeySchema = z.object({
  label: z.string().trim().min(2, 'Enter a name of 2 to 80 characters').max(80, 'Enter a name of 2 to 80 characters'),
  scope: z.enum(OWNER_SCOPES),
});
export type AccessKeyInput = z.infer<typeof accessKeySchema>;

/** A manager asking. The owner reads the note to decide, so it is required. */
export const accessRequestSchema = z.object({
  scope: z.enum(REQUEST_SCOPES),
  note: note.min(5, 'Say in a few words what you will use it for'),
});
export type AccessRequestInput = z.infer<typeof accessRequestSchema>;

/** The owner giving access without waiting for a request. */
export const grantAccessSchema = z.object({ profileId: z.uuid('Choose a manager'), scope: z.enum(REQUEST_SCOPES), note });
export type GrantAccessInput = z.infer<typeof grantAccessSchema>;

export const decisionSchema = z.object({ id: z.uuid(), decision: z.enum(['approved', 'declined', 'revoked']), note });
export type DecisionInput = z.infer<typeof decisionSchema>;
