import { QueryClient } from '@tanstack/react-query';
import {
  chatUnreadStatusQueryKey,
  clearChatUnreadStatus,
  recheckChatUnreadStatus,
  syncChatUnreadStatuses,
} from 'src/features/chat/chatUnreadStatus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const row = (patientId: string, hasUnreadMessages?: boolean): Parameters<typeof syncChatUnreadStatuses>[1][number] => ({
  patient: { id: patientId },
  ...(hasUnreadMessages === undefined ? {} : { smsModel: { hasUnreadMessages } }),
});

let queryClient: QueryClient;
const dotOf = (patientId: string): boolean | undefined =>
  queryClient.getQueryData<{ hasUnreadMessages: boolean }>(chatUnreadStatusQueryKey(patientId))?.hasUnreadMessages;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
  queryClient = new QueryClient();
});

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
});

describe('shared chat unread status', () => {
  it("gives every visit of a patient one dot, set when any of the board's rows has unread messages", () => {
    syncChatUnreadStatuses(
      queryClient,
      [row('p-1', false), row('p-1', true), row('p-2', false), row('p-3')],
      Date.now()
    );

    expect(dotOf('p-1')).toBe(true);
    expect(dotOf('p-2')).toBe(false);
    expect(dotOf('p-3')).toBeUndefined();
  });

  it('clears the dot for all of the patient’s rows at once, and a board request started before that does not bring it back', () => {
    const boardRequestedAt = Date.now();
    syncChatUnreadStatuses(queryClient, [row('p-1', true)], boardRequestedAt);

    vi.advanceTimersByTime(1_000);
    clearChatUnreadStatus(queryClient, 'p-1');
    expect(dotOf('p-1')).toBe(false);

    syncChatUnreadStatuses(queryClient, [row('p-1', true)], boardRequestedAt + 500);
    expect(dotOf('p-1')).toBe(false);
  });

  it('lets a board request started after the messages were marked read show a new unread message', async () => {
    clearChatUnreadStatus(queryClient, 'p-1');
    await recheckChatUnreadStatus(queryClient, 'p-1', async () => ({ hasUnreadMessages: false }));

    vi.advanceTimersByTime(30_000);
    syncChatUnreadStatuses(queryClient, [row('p-1', true)], Date.now());

    expect(dotOf('p-1')).toBe(true);
  });

  it('ignores a board request started while marking read is still pending', async () => {
    clearChatUnreadStatus(queryClient, 'p-1');

    vi.advanceTimersByTime(500);
    syncChatUnreadStatuses(queryClient, [row('p-1', true), row('p-2', true)], Date.now());
    expect(dotOf('p-1')).toBe(false);
    expect(dotOf('p-2')).toBe(true);

    const requestedWhilePending = Date.now();
    vi.advanceTimersByTime(500);
    await recheckChatUnreadStatus(queryClient, 'p-1', async () => ({ hasUnreadMessages: false }));

    syncChatUnreadStatuses(queryClient, [row('p-1', true)], requestedWhilePending);
    expect(dotOf('p-1')).toBe(false);
  });

  it('stops ignoring the board once the re-check settles, even if it fails', async () => {
    clearChatUnreadStatus(queryClient, 'p-1');
    await expect(
      recheckChatUnreadStatus(queryClient, 'p-1', async () => {
        throw new Error('offline');
      })
    ).rejects.toThrow('offline');

    vi.advanceTimersByTime(500);
    syncChatUnreadStatuses(queryClient, [row('p-1', true)], Date.now());
    expect(dotOf('p-1')).toBe(true);
  });

  it('re-checks with a new request instead of reusing one started before the messages were marked read', async () => {
    vi.useRealTimers();
    let answerStaleRequest: (value: { hasUnreadMessages: boolean }) => void = () => {};
    const staleRequest = queryClient.fetchQuery({
      queryKey: chatUnreadStatusQueryKey('p-1'),
      queryFn: () => new Promise<{ hasUnreadMessages: boolean }>((resolve) => (answerStaleRequest = resolve)),
    });
    staleRequest.catch(() => undefined);

    const recheck = recheckChatUnreadStatus(queryClient, 'p-1', async () => ({ hasUnreadMessages: false }));
    answerStaleRequest({ hasUnreadMessages: true });

    expect(await recheck).toEqual({ hasUnreadMessages: false });
    expect(dotOf('p-1')).toBe(false);
  });
});
