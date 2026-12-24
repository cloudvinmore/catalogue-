import { z } from 'zod';
import { MCP_SCOPES } from '@/lib/mcp/scopes';

/** The "Create access key" form, checked in the browser and again by the action. */
export const accessKeySchema = z.object({
  label: z.string().trim().min(2, 'Enter a name of 2 to 80 characters').max(80, 'Enter a name of 2 to 80 characters'),
  scope: z.enum(MCP_SCOPES),
});
export type AccessKeyInput = z.infer<typeof accessKeySchema>;
