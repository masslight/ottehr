import { DateTime } from 'luxon';
import { z } from 'zod';
import { ConversationMessage } from './messaging.types';

export const GET_CONVERSATION_DEFAULT_PAGE_SIZE = 30;
export const GET_CONVERSATION_MAX_PAGE_SIZE = 100;

const sentTime = z.string().datetime({ offset: true });

export const GetConversationInputSchema = z
  .object({
    patientId: z.string().trim().min(1),
    timezone: z.string().refine((timezone) => DateTime.now().setZone(timezone).isValid, 'Invalid timezone'),
    before: sentTime.optional(),
    after: sentTime.optional(),
    limit: z.number().int().min(1).max(GET_CONVERSATION_MAX_PAGE_SIZE).optional(),
  })
  .refine((input) => !(input.before && input.after), 'Pass either "before" or "after", not both');

export type GetConversationInput = z.input<typeof GetConversationInputSchema>;

export const isGetConversationPageRequest = (input: GetConversationInput): boolean =>
  input.before !== undefined || input.after !== undefined || input.limit !== undefined;

export type GetConversationZambdaOutput = ConversationMessage[];

export interface GetConversationPage {
  messages: ConversationMessage[];
  nextCursor?: string;
}
