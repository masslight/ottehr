import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useVideoCallStore } from '../../src/telemed/features/video-call/video-call.store';
import { VideoRoom } from '../../src/telemed/features/video-call/VideoRoom';

const chime = vi.hoisted(() => ({
  contentTiles: [] as number[],
  roster: {} as Record<string, { chimeAttendeeId: string; externalUserId?: string }>,
  attendeeIdToTileId: {} as Record<string, number>,
  isMobile: false,
}));

vi.mock('amazon-chime-sdk-component-library-react', async () => {
  const { createElement } = await import('react');
  return {
    useContentShareState: () => ({ tiles: chime.contentTiles }),
    useRosterState: () => ({ roster: chime.roster }),
    useRemoteVideoTileState: () => ({ attendeeIdToTileId: chime.attendeeIdToTileId }),
    useLocalVideo: () => ({ isVideoEnabled: false }),
    ContentShare: ({ tileId }: { tileId: number }) =>
      createElement('div', { 'data-testid': 'content-share' }, `content-${tileId}`),
    RemoteVideo: ({ tileId }: { tileId: number }) =>
      createElement('div', { 'data-testid': 'remote-video' }, `remote-${tileId}`),
    LocalVideo: () => null,
  };
});

vi.mock('src/telemed/features/video-call/VideoControls', () => ({ VideoControls: () => null }));
vi.mock('src/telemed/hooks/useIsMobile', () => ({ useIsMobile: () => chime.isMobile }));

describe('VideoRoom screen share (patient and invited participants)', () => {
  beforeEach(() => {
    chime.contentTiles = [];
    chime.isMobile = false;
    chime.roster = {
      'provider-1': { chimeAttendeeId: 'provider-1' },
      'interpreter-1': { chimeAttendeeId: 'interpreter-1' },
      'patient-1': { chimeAttendeeId: 'patient-1' },
    };
    chime.attendeeIdToTileId = { 'provider-1': 3, 'interpreter-1': 4 };
    useVideoCallStore.setState({ meetingData: { Meeting: {}, Attendee: { AttendeeId: 'patient-1' } } });
  });

  test('shows the provider as the main view when nothing is shared', () => {
    render(<VideoRoom />);

    expect(screen.queryByTestId('content-share')).toBeNull();
    expect(screen.getAllByTestId('remote-video').map((tile) => tile.textContent)).toEqual(['remote-3', 'remote-4']);
  });

  test.each([false, true])(
    'shows shared content as the main view with every participant as a thumbnail (mobile: %s)',
    (isMobile) => {
      chime.isMobile = isMobile;
      chime.contentTiles = [9];
      render(<VideoRoom />);

      expect(screen.getByTestId('content-share').textContent).toBe('content-9');
      expect(
        screen
          .getAllByTestId('remote-video')
          .map((tile) => tile.textContent)
          .sort()
      ).toEqual(['remote-3', 'remote-4']);
    }
  );

  test('returns to the normal layout when sharing stops', () => {
    chime.contentTiles = [9];
    const { rerender } = render(<VideoRoom />);
    chime.contentTiles = [];
    rerender(<VideoRoom />);

    expect(screen.queryByTestId('content-share')).toBeNull();
  });
});
