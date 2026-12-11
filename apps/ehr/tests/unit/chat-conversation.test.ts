import { ConversationMessage } from 'utils/lib/types/api/messaging.types';
import { describe, expect, it } from 'vitest';
import {
  CHAT_POLL_OVERLAP_MS,
  markReadUpTo,
  mergeConversationMessages,
  newestSentAt,
  pollAfter,
  readCutoff,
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

  it('replaces a send kept after its poll failed with the copy the server shows, whichever recipient it went to', () => {
    const kept = { ...message('copy-1', '2026-01-01T10:00:05.000Z'), sendIds: ['copy-1', 'copy-2'], isLocal: true };
    const polled = [message('copy-2', '2026-01-01T10:00:00.300Z')];

    const merged = mergeConversationMessages([kept], polled);

    expect(merged.map((m) => m.id)).toEqual(['copy-2']);
    expect(merged[0].isLocal).toBeUndefined();
  });

  it('replaces a copy of a send already shown when a poll brings a later copy of the same send', () => {
    const shown = [message('copy-a', '2026-01-01T10:00:00.000Z')];
    const polled = [{ ...message('copy-b', '2026-01-01T10:00:00.150Z'), sendIds: ['copy-a', 'copy-b'] }];

    expect(mergeConversationMessages(shown, polled).map((m) => m.id)).toEqual(['copy-b']);
  });

  it('reads up to the newest message shown, whoever sent it, but not past a send the server has not shown yet', () => {
    const shown = [
      message('patient', '2026-01-01T09:00:00.000Z', { isRead: false, isFromPatient: true }),
      message('staff', '2026-01-01T10:00:00.000Z'),
      { ...message('local-send', '2026-01-01T11:00:00.000Z'), sendIds: ['local-send'], isLocal: true },
    ];

    expect(readCutoff(shown)).toBe('2026-01-01T10:00:00.000Z');
  });
});
