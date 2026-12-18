import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { enqueueSnackbar } from 'notistack';
import { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { ScreenShareBanner } from '../../src/features/visits/telemed/components/appointment/ScreenShareBanner';
import { VideoMinimizedContext } from '../../src/features/visits/telemed/components/appointment/videoLayoutContext';
import { VideoRoom } from '../../src/features/visits/telemed/components/appointment/VideoRoom';
import { cancelPendingScreenCapture, useScreenShare } from '../../src/features/visits/telemed/hooks/useScreenShare';
import { useVideoCallStore } from '../../src/features/visits/telemed/state/video-call/video-call.store';

const chime = vi.hoisted(() => ({
  controls: {
    toggleContentShare: vi.fn(),
    isLocalUserSharing: false,
    isLocalShareLoading: false,
  },
  contentTiles: [] as number[],
  contentTileIdToAttendeeId: {} as Record<string, string>,
  roster: {} as Record<string, { chimeAttendeeId: string; externalUserId?: string }>,
  attendeeIdToTileId: {} as Record<string, number>,
}));

vi.mock('amazon-chime-sdk-component-library-react', async () => {
  const { createElement } = await import('react');
  return {
    useContentShareControls: () => chime.controls,
    useContentShareState: () => ({ tiles: chime.contentTiles, tileIdToAttendeeId: chime.contentTileIdToAttendeeId }),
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
    cancelPendingScreenCapture();
    chime.controls.isLocalUserSharing = false;
    chime.controls.isLocalShareLoading = false;
    chime.controls.toggleContentShare.mockResolvedValue(undefined);
    chime.contentTiles = [];
    chime.contentTileIdToAttendeeId = {};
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
      await act(async () => {
        pendingToggle = result.current.toggle();
        await vi.waitFor(() => expect(chime.controls.toggleContentShare).toHaveBeenCalled());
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

    test('offers the current tab without its audio and shares the picked stream', async () => {
      const stream = {} as MediaStream;
      const getDisplayMedia = vi.fn().mockResolvedValue(stream);
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
      const { result } = renderHook(() => useScreenShare());

      await act(() => result.current.toggle());

      expect(getDisplayMedia).toHaveBeenCalledWith(
        expect.objectContaining({ selfBrowserSurface: 'include', audio: false })
      );
      expect(chime.controls.toggleContentShare).toHaveBeenCalledWith(stream);
    });

    test('silently ignores a picker dismissed before the share reaches the SDK', async () => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getDisplayMedia: vi.fn().mockRejectedValue(domError('NotAllowedError')) },
      });
      const { result } = renderHook(() => useScreenShare());

      await act(() => result.current.toggle());

      expect(chime.controls.toggleContentShare).not.toHaveBeenCalled();
      expect(enqueueSnackbar).not.toHaveBeenCalled();
    });

    test('ignores clicks while the screen picker is open', async () => {
      let pick: (stream: MediaStream) => void = () => undefined;
      const getDisplayMedia = vi.fn(() => new Promise<MediaStream>((resolve) => (pick = resolve)));
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
      const { result } = renderHook(() => useScreenShare());

      let pendingToggle: Promise<void> = Promise.resolve();
      await act(async () => {
        pendingToggle = result.current.toggle();
        await result.current.toggle();
      });

      expect(getDisplayMedia).toHaveBeenCalledTimes(1);

      const stream = { getTracks: () => [] } as unknown as MediaStream;

      await act(async () => {
        pick(stream);
        await pendingToggle;
      });

      expect(chime.controls.toggleContentShare).toHaveBeenCalledTimes(1);
      expect(chime.controls.toggleContentShare).toHaveBeenCalledWith(stream);
    });

    test('stops a screen picked after the call was torn down instead of sharing it', async () => {
      let pick: (stream: MediaStream) => void = () => undefined;
      const getDisplayMedia = vi.fn(() => new Promise<MediaStream>((resolve) => (pick = resolve)));
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
      const { result, unmount } = renderHook(() => useScreenShare());

      const pendingToggle = result.current.toggle();
      unmount();
      cancelPendingScreenCapture();

      const stop = vi.fn();
      pick({ getTracks: () => [{ stop }] } as unknown as MediaStream);
      await pendingToggle;

      expect(stop).toHaveBeenCalledTimes(1);
      expect(chime.controls.toggleContentShare).not.toHaveBeenCalled();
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

    test("shows the patient's shared screen as the main view and moves the patient to a thumbnail", () => {
      chime.contentTiles = [7];
      chime.contentTileIdToAttendeeId = { '7': 'patient-1#content' };
      render(<VideoRoom />);

      expect(screen.getByTestId('content-share').textContent).toBe('content-7');
      expect(screen.getByTestId('remote-video').textContent).toBe('remote-2');
    });

    test('keeps only the call controls when the call is minimized, and expands back', async () => {
      const expand = vi.fn();
      render(
        <VideoMinimizedContext.Provider value={expand}>
          <VideoRoom />
        </VideoMinimizedContext.Provider>
      );

      expect(screen.getByTestId(dataTestIds.telemedEhrFlow.videoTiles)).not.toBeVisible();
      await userEvent.click(screen.getByTestId(dataTestIds.telemedEhrFlow.expandVideoCallButton));
      expect(expand).toHaveBeenCalledTimes(1);
    });

    test("hides the provider's own share so sharing the call tab does not repeat the call inside itself", () => {
      chime.contentTiles = [7];
      chime.contentTileIdToAttendeeId = { '7': 'local-1#content' };
      chime.controls.isLocalUserSharing = true;
      render(<VideoRoom />);

      expect(screen.queryByTestId('content-share')).toBeNull();
      expect(screen.getByTestId('remote-video').textContent).toBe('remote-2');
      expect(screen.getByTestId(dataTestIds.telemedEhrFlow.screenShareBanner)).toBeTruthy();
    });
  });
});
