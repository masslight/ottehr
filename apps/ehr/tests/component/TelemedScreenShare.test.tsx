import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { enqueueSnackbar } from 'notistack';
import { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { ScreenShareBanner } from '../../src/features/visits/telemed/components/appointment/ScreenShareBanner';
import { VideoRoom } from '../../src/features/visits/telemed/components/appointment/VideoRoom';
import { useScreenShare } from '../../src/features/visits/telemed/hooks/useScreenShare';
import { useVideoCallStore } from '../../src/features/visits/telemed/state/video-call/video-call.store';

const chime = vi.hoisted(() => ({
  controls: {
    toggleContentShare: vi.fn(),
    isLocalUserSharing: false,
    isLocalShareLoading: false,
  },
  contentTiles: [] as number[],
  roster: {} as Record<string, { chimeAttendeeId: string; externalUserId?: string }>,
  attendeeIdToTileId: {} as Record<string, number>,
}));

vi.mock('amazon-chime-sdk-component-library-react', async () => {
  const { createElement } = await import('react');
  return {
    useContentShareControls: () => chime.controls,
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

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('../../src/features/visits/telemed/components/appointment/VideoControls', () => ({
  VideoControls: (): ReactNode => null,
}));
vi.mock('../../src/features/visits/telemed/components/appointment/VideoTimer', () => ({
  VideoTimer: (): ReactNode => null,
}));

const domError = (name: string): Error => Object.assign(new Error(name), { name });

const setShareState = (state: { sharing: boolean; loading: boolean }): void => {
  chime.controls.isLocalUserSharing = state.sharing;
  chime.controls.isLocalShareLoading = state.loading;
};

describe('Telemed screen share (provider)', () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    vi.clearAllMocks();
    chime.controls.isLocalUserSharing = false;
    chime.controls.isLocalShareLoading = false;
    chime.controls.toggleContentShare.mockResolvedValue(undefined);
    chime.contentTiles = [];
    chime.roster = { 'patient-1': { chimeAttendeeId: 'patient-1' }, 'local-1': { chimeAttendeeId: 'local-1' } };
    chime.attendeeIdToTileId = { 'patient-1': 2 };
    useVideoCallStore.setState({ meetingData: { Meeting: {}, Attendee: { AttendeeId: 'local-1' } } });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn() },
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices });
  });

  describe('useScreenShare', () => {
    test('is unsupported when the browser cannot capture the screen', () => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {} });
      const { result } = renderHook(() => useScreenShare());
      expect(result.current.isSupported).toBe(false);
    });

    test('silently ignores a dismissed screen picker', async () => {
      chime.controls.toggleContentShare.mockRejectedValue(domError('NotAllowedError'));
      const { result } = renderHook(() => useScreenShare());

      await result.current.toggle();

      expect(result.current.isSupported).toBe(true);
      expect(chime.controls.toggleContentShare).toHaveBeenCalledTimes(1);
      expect(enqueueSnackbar).not.toHaveBeenCalled();
    });

    test('reports other failures', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      chime.controls.toggleContentShare.mockRejectedValue(domError('NotReadableError'));
      const { result } = renderHook(() => useScreenShare());

      await result.current.toggle();

      expect(enqueueSnackbar).toHaveBeenCalledWith(expect.stringContaining('Unable to share your screen'), {
        variant: 'error',
      });
    });

    test('reports a share the meeting rejected after the screen was picked', async () => {
      const { result, rerender } = renderHook(() => useScreenShare());

      await act(() => result.current.toggle());
      setShareState({ sharing: false, loading: true });
      rerender();
      expect(enqueueSnackbar).not.toHaveBeenCalled();

      setShareState({ sharing: false, loading: false });
      rerender();

      expect(enqueueSnackbar).toHaveBeenCalledTimes(1);
    });

    test('stays quiet when the share starts and is later stopped', async () => {
      const { result, rerender } = renderHook(() => useScreenShare());

      await act(() => result.current.toggle());
      setShareState({ sharing: false, loading: true });
      rerender();
      setShareState({ sharing: true, loading: false });
      rerender();
      setShareState({ sharing: false, loading: false });
      rerender();

      expect(enqueueSnackbar).not.toHaveBeenCalled();
    });

    test('stays quiet when sharing starts before the SDK call resolves and is later stopped', async () => {
      let resolveStart: () => void = () => undefined;
      chime.controls.toggleContentShare.mockImplementation(
        () => new Promise<void>((resolve) => (resolveStart = resolve))
      );
      const { result, rerender } = renderHook(() => useScreenShare());

      let pendingToggle: Promise<void> = Promise.resolve();
      act(() => {
        pendingToggle = result.current.toggle();
      });
      setShareState({ sharing: true, loading: false });
      rerender();
      await act(async () => {
        resolveStart();
        await pendingToggle;
      });
      setShareState({ sharing: false, loading: false });
      rerender();

      expect(enqueueSnackbar).not.toHaveBeenCalled();
    });

    test('stays quiet when the provider cancels a share that is still starting', async () => {
      const { result, rerender } = renderHook(() => useScreenShare());

      await act(() => result.current.toggle());
      setShareState({ sharing: false, loading: true });
      rerender();
      await act(() => result.current.toggle());
      setShareState({ sharing: false, loading: false });
      rerender();

      expect(chime.controls.toggleContentShare).toHaveBeenCalledTimes(2);
      expect(enqueueSnackbar).not.toHaveBeenCalled();
    });
  });

  describe('ScreenShareBanner', () => {
    test('is hidden while not sharing', () => {
      render(<ScreenShareBanner />);
      expect(screen.queryByTestId(dataTestIds.telemedEhrFlow.screenShareBanner)).toBeNull();
    });

    test('shows the indicator and stops sharing', async () => {
      chime.controls.isLocalUserSharing = true;
      render(<ScreenShareBanner />);

      expect(screen.getByText('You are sharing your screen')).toBeTruthy();
      await userEvent.click(screen.getByTestId(dataTestIds.telemedEhrFlow.stopScreenShareButton));

      expect(chime.controls.toggleContentShare).toHaveBeenCalledTimes(1);
    });
  });

  describe('VideoRoom', () => {
    test('shows the patient as the main view when nothing is shared', () => {
      render(<VideoRoom />);

      expect(screen.queryByTestId('content-share')).toBeNull();
      expect(screen.getByTestId('remote-video').textContent).toBe('remote-2');
    });

    test('shows shared content as the main view and moves the patient to a thumbnail', () => {
      chime.contentTiles = [7];
      chime.controls.isLocalUserSharing = true;
      render(<VideoRoom />);

      expect(screen.getByTestId('content-share').textContent).toBe('content-7');
      expect(screen.getByTestId('remote-video').textContent).toBe('remote-2');
      expect(screen.getByTestId(dataTestIds.telemedEhrFlow.screenShareBanner)).toBeTruthy();
    });
  });
});
