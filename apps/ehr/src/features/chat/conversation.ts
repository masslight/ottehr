import { ConversationMessage } from 'utils/lib/types/api/messaging.types';

export const CHAT_POLL_OVERLAP_MS = 2 * 60 * 1000;

const sentMs = (message: ConversationMessage): number => new Date(message.sentAt).getTime();

export interface ShownMessage extends ConversationMessage {
  isLocal?: boolean;
}

export const sendIdsOf = (message: ConversationMessage): string[] => message.sendIds ?? [message.id];

export const mergeConversationMessages = <T extends ShownMessage>(shown: T[], fetched: ConversationMessage[]): T[] => {
  const fetchedIds = new Set(fetched.flatMap(sendIdsOf));
  const byId = new Map<string, T>(
    shown
      .filter((message) => !sendIdsOf(message).some((id) => fetchedIds.has(id)))
      .map((message) => [message.id, message])
  );
  fetched.forEach((message) => byId.set(message.id, message as T));
  return Array.from(byId.values()).sort((a, b) => sentMs(a) - sentMs(b));
};

export const readCutoff = (shown: ShownMessage[]): string | undefined =>
  newestSentAt(shown.filter((message) => !message.isLocal));

export const newestSentAt = (messages: ConversationMessage[]): string | undefined =>
  messages.reduce<ConversationMessage | undefined>(
    (newest, message) => (message.sentAt && (!newest || sentMs(message) > sentMs(newest)) ? message : newest),
    undefined
  )?.sentAt;

export const pollAfter = (messages: ConversationMessage[]): string | undefined => {
  const newest = newestSentAt(messages);
  return newest ? new Date(new Date(newest).getTime() - CHAT_POLL_OVERLAP_MS).toISOString() : undefined;
};

export const markReadUpTo = <T extends ConversationMessage>(messages: T[], sentUpTo: string): T[] => {
  const upTo = new Date(sentUpTo).getTime();
  return messages.map((message) =>
    !message.isRead && message.isFromPatient && sentMs(message) <= upTo ? { ...message, isRead: true } : message
  );
};
