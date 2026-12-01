import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DefaultBrowserBehavior, NotReadableError } from 'amazon-chime-sdk-js';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CallSettings } from '../../src/telemed/components/CallSettings/CallSettings';
import { MicrophoneSettings } from '../../src/telemed/components/CallSettings/MicrophoneSettings';
import { useCallSettingsStore } from '../../src/telemed/features/video-call/call-settings.store';
import { resetMediaInputFailureReports } from '../../src/telemed/features/video-call/media-input-failure';

const previewController = vi.hoisted(() => ({
  listVideoInputDevices: vi.fn(),
  listAudioInputDevices: vi.fn(),
  listAudioOutputDevices: vi.fn(),
  startVideoInput: vi.fn(),
  stopVideoInput: vi.fn(),
  stopAudioInput: vi.fn(),
  startVideoPreviewForVideoInput: vi.fn(),
  stopVideoPreviewForVideoInput: vi.fn(),
  chooseAudioOutput: vi.fn(),
}));

vi.mock('amazon-chime-sdk-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('amazon-chime-sdk-js')>()),
  DefaultDeviceController: vi.fn(function DefaultDeviceController() {
    return previewController;
  }),
}));

vi.mock('utils/lib/frontend/sentry', () => ({ safelyCaptureException: vi.fn() }));

const getUserMedia = vi.fn();

const fakeStream = (): { stream: MediaStream; stop: ReturnType<typeof vi.fn> } => {
  const stop = vi.fn();
  return { stream: { getTracks: () => [{ stop }] } as unknown as MediaStream, stop };
};

const recordButton = (): HTMLButtonElement =>
  screen.getByTestId('KeyboardVoiceIcon').closest('button') as HTMLButtonElement;

describe('call settings media failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    getUserMedia.mockResolvedValue(fakeStream().stream);
    previewController.listVideoInputDevices.mockResolvedValue([{ deviceId: 'cam-1', label: 'Camera' }]);
    previewController.listAudioInputDevices.mockResolvedValue([{ deviceId: 'mic-1', label: 'Mic' }]);
    previewController.listAudioOutputDevices.mockResolvedValue([]);
    previewController.startVideoInput.mockResolvedValue(undefined);
    useCallSettingsStore.setState({ videoInput: '', audioInput: '', audioOutput: '' });
    resetMediaInputFailureReports();
    vi.spyOn(DefaultBrowserBehavior.prototype, 'hasWebKitWebRTC').mockReturnValue(false);
    vi.spyOn(DefaultBrowserBehavior.prototype, 'osName').mockReturnValue('Mac OS');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('microphone test', () => {
    const renderMicrophoneSettings = (): ReturnType<typeof render> =>
      render(<MicrophoneSettings selectedAudioDevice="" setSelectedAudioDevice={vi.fn()} audioDevices={[]} />);

    test('enables recording once the microphone is available', async () => {
      renderMicrophoneSettings();

      await waitFor(() => expect(recordButton().disabled).toBe(false));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    test('explains a blocked microphone, disables recording and reports the original error once', async () => {
      const error = new DOMException('Permission denied', 'NotAllowedError');
      getUserMedia.mockRejectedValue(error);
      renderMicrophoneSettings();

      expect((await screen.findByRole('alert')).textContent).toContain(
        'Microphone access is blocked. Use the icon next to the web address to allow the microphone for this site, then select Try again.'
      );
      expect(recordButton().disabled).toBe(true);
      expect(safelyCaptureException).toHaveBeenCalledTimes(1);
      expect(safelyCaptureException).toHaveBeenCalledWith(error, {
        level: 'warning',
        tags: { mediaInput: 'microphone', mediaInputFailure: 'blocked', mediaInputContext: 'settings' },
      });

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
      expect(safelyCaptureException).toHaveBeenCalledTimes(1);

      getUserMedia.mockResolvedValue(fakeStream().stream);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(recordButton().disabled).toBe(false);
    });

    test('does not report the same failure again when the settings are reopened', async () => {
      getUserMedia.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
      const { unmount } = renderMicrophoneSettings();
      await screen.findByRole('alert');
      unmount();

      renderMicrophoneSettings();

      expect((await screen.findByRole('alert')).textContent).toContain('Microphone access is blocked.');
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(safelyCaptureException).toHaveBeenCalledTimes(1);
    });

    test('releases the test microphone when the settings close', async () => {
      const { stream, stop } = fakeStream();
      getUserMedia.mockResolvedValue(stream);
      const { unmount } = renderMicrophoneSettings();
      await waitFor(() => expect(recordButton().disabled).toBe(false));

      unmount();

      expect(stop).toHaveBeenCalledTimes(1);
    });

    test('releases a microphone that arrives after the settings closed', async () => {
      const { stream, stop } = fakeStream();
      let resolveStream: (value: MediaStream) => void = () => undefined;
      getUserMedia.mockReturnValue(new Promise<MediaStream>((resolve) => (resolveStream = resolve)));
      const { unmount } = renderMicrophoneSettings();

      unmount();
      resolveStream(stream);

      await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    });
  });

  describe('camera test', () => {
    test('explains a camera that cannot start, closes the preview and recovers on retry', async () => {
      const error = new NotReadableError(new DOMException('Could not start video source', 'NotReadableError'));
      previewController.startVideoInput.mockRejectedValue(error);
      render(<CallSettings onClose={vi.fn()} />);
      await waitFor(() => expect(useCallSettingsStore.getState().videoInput).toBe('cam-1'));

      await userEvent.click(screen.getByTestId('VideocamIcon'));

      expect((await screen.findByRole('alert')).textContent).toContain(
        "We couldn't turn on your camera. Make sure it's connected and not being used by another app, then select Try again."
      );
      expect(previewController.startVideoInput).toHaveBeenCalledWith('cam-1');
      expect(screen.queryByRole('button', { name: 'Hide video' })).toBeNull();
      expect(previewController.startVideoPreviewForVideoInput).not.toHaveBeenCalled();
      expect(safelyCaptureException).toHaveBeenCalledWith(error, {
        level: 'warning',
        tags: { mediaInput: 'camera', mediaInputFailure: 'unavailable', mediaInputContext: 'settings' },
      });

      previewController.startVideoInput.mockResolvedValue(undefined);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(previewController.startVideoPreviewForVideoInput).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: 'Hide video' })).toBeTruthy();
    });

    test('tests a listed camera when the saved one is no longer connected', async () => {
      useCallSettingsStore.setState({ videoInput: 'unplugged-cam' });
      previewController.listVideoInputDevices.mockResolvedValue([
        { deviceId: 'cam-1', label: 'Camera' },
        { deviceId: 'cam-2', label: 'Other camera' },
      ]);
      render(<CallSettings onClose={vi.fn()} />);

      await userEvent.click(screen.getByTestId('VideocamIcon'));

      await waitFor(() => expect(previewController.startVideoInput).toHaveBeenLastCalledWith('cam-1'));
      expect(previewController.startVideoInput).not.toHaveBeenCalledWith('unplugged-cam');
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
