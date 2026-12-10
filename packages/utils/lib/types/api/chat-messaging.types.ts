import { z } from 'zod';

export const SendChatMessageInputSchema = z.object({
  patientId: z.string().trim().uuid(),
  message: z.string().trim().min(1).max(1600),
});

export type SendChatMessageInput = z.output<typeof SendChatMessageInputSchema>;

export interface SendChatMessageRecipientResult {
  recipientResourceUri: string;
  communicationId?: string;
  error?: string;
}

export interface SendChatMessageResponse {
  results: SendChatMessageRecipientResult[];
}

export const MarkChatMessagesReadInputSchema = z
  .object({
    patientId: z.string().trim().uuid(),
    messageIds: z.array(z.string().trim().uuid()).min(1).max(1000).optional(),
    sentUpTo: z.string().datetime({ offset: true }).optional(),
  })
  .refine((input) => input.messageIds !== undefined || input.sentUpTo !== undefined, {
    message: 'Pass "messageIds", "sentUpTo" or both',
  });

export type MarkChatMessagesReadInput = z.output<typeof MarkChatMessagesReadInputSchema>;

export interface MarkChatMessagesReadResponse {
  markedCount: number;
}
