import { ConversationMessage } from 'utils/lib/types/api/messaging.types';
import { describe, expect, it } from 'vitest';
import {
  CHAT_POLL_OVERLAP_MS,
  markReadUpTo,
  mergeConversationMessages,
  newestSentAt,
  pollAfter,
} from '../../src/features/chat/conversation';

const message = (id: string, sentAt: string, overrides: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id,
  sender: 'someone',
  sentAt,
  sentDay: '',
  sentTime: '',
  content: id,
  isRead: true,
  isFromPatient: false,
  ...overrides,
});

describe('chat conversation helpers', () => {
  it('puts an older page before the messages shown and a poll after them, replacing ones it brings again', () => {
    const shown = [message('b', '2026-01-01T10:00:00.000Z', { isRead: false, isFromPatient: true })];
    const older = [message('a', '2026-01-01T09:00:00.000Z')];
    const polled = [
      message('b', '2026-01-01T10:00:00.000Z', { isRead: true, isFromPatient: true }),
      message('c', '2026-01-01T11:00:00.000Z'),
    ];

    const merged = mergeConversationMessages(mergeConversationMessages(shown, older), polled);

    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(merged[1].isRead).toBe(true);
  });

  it('polls from a little below the newest message shown', () => {
    const messages = [message('a', '2026-01-01T11:00:00.000Z'), message('b', '2026-01-01T09:00:00.000Z')];

    expect(newestSentAt(messages)).toBe('2026-01-01T11:00:00.000Z');
    expect(pollAfter(messages)).toBe(new Date(Date.UTC(2026, 0, 1, 11) - CHAT_POLL_OVERLAP_MS).toISOString());
    expect(pollAfter([])).toBeUndefined();
  });

  it("marks read only the patient's messages up to the given time", () => {
    const messages = [
      message('old', '2026-01-01T09:00:00.000Z', { isRead: false, isFromPatient: true }),
      message('new', '2026-01-01T11:00:00.000Z', { isRead: false, isFromPatient: true }),
    ];

    expect(markReadUpTo(messages, '2026-01-01T10:00:00.000Z').map((m) => m.isRead)).toEqual([true, false]);
  });
});
