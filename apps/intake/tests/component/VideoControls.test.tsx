import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DefaultBrowserBehavior, NotReadableError, PermissionDeniedError } from 'amazon-chime-sdk-js';
import { MemoryRouter } from 'react-router-dom';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCallSettingsStore } from '../../src/telemed/features/video-call/call-settings.store';
import {
  getMediaInputFailure,
  resetMediaInputFailureReports,
} from '../../src/telemed/features/video-call/media-input-failure';
import { useVideoCallStore } from '../../src/telemed/features/video-call/video-call.store';
import { VideoControls } from '../../src/telemed/features/video-call/VideoControls';

const chime = vi.hoisted(() => ({
  audioVideo: {
    startAudioInput: vi.fn(),
    startVideoInput: vi.fn(),
    startLocalVideoTile: vi.fn(),
  },
  meetingManager: { selectVideoInputDevice: vi.fn() },
  localVideo: {
    isVideoEnabled: false,
    setIsVideoEnabled: vi.fn(),
    hasReachedVideoLimit: false,
    toggleVideo: vi.fn(),
  },
  toggleMute: vi.fn(),
}));

vi.mock('amazon-chime-sdk-component-library-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('amazon-chime-sdk-component-library-react')>();
  return {
    ...actual,
    useAudioVideo: () => chime.audioVideo,
    useMeetingManager: () => chime.meetingManager,
    useMeetingStatus: () => actual.MeetingStatus.Succeeded,
    useAudioInputs: () => ({ devices: [{ deviceId: 'mic-1', label: 'Mic' }], selectedDevice: 'mic-1' }),
    useVideoInputs: () => ({ devices: [{ deviceId: 'cam-1', label: 'Camera' }], selectedDevice: 'cam-1' }),
    useLocalVideo: () => chime.localVideo,
    useToggleLocalMute: () => ({ muted: false, toggleMute: chime.toggleMute }),
  };
});

vi.mock('utils/lib/frontend/sentry', () => ({ safelyCaptureException: vi.fn() }));
vi.mock('src/App', () => ({ intakeFlowPageRoute: { VideoCall: { path: '/video-call' } } }));
vi.mock('src/telemed/components/SideCardList', () => ({ SideCardList: () => null }));
vi.mock('src/telemed/features/video-call/ConfirmEndCallDialog', () => ({ ConfirmEndCallDialog: () => null }));
vi.mock('src/telemed/components/CallSettings/CallSettings', async () => {
  const { createElement } = await import('react');
  return {
    CallSettings: ({ onClose }: { onClose: () => void }) =>
      createElement('button', { onClick: onClose }, 'Close settings'),
  };
});

const browserDenial = (): PermissionDeniedError =>
  new PermissionDeniedError(new DOMException('Permission denied', 'NotAllowedError'), 'Permission denied by browser');

const renderControls = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter initialEntries={['/video-call']}>
      <VideoControls />
    </MemoryRouter>
  );

const openAndCloseSettings = async (): Promise<void> => {
  await userEvent.click(screen.getByTestId('SettingsIcon'));
  await userEvent.click(await screen.findByText('Setting'));
  await userEvent.click(await screen.findByRole('button', { name: 'Close settings' }));
};

describe('VideoControls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chime.localVideo.isVideoEnabled = false;
    chime.audioVideo.startAudioInput.mockResolvedValue(undefined);
    chime.audioVideo.startVideoInput.mockResolvedValue(undefined);
    useVideoCallStore.setState({ mediaInputFailures: {} });
    useCallSettingsStore.setState({ videoInput: '', audioInput: '', audioOutput: '' });
    resetMediaInputFailureReports();
    vi.spyOn(DefaultBrowserBehavior.prototype, 'hasWebKitWebRTC').mockReturnValue(false);
    vi.spyOn(DefaultBrowserBehavior.prototype, 'osName').mockReturnValue('Mac OS');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('mutes and unmutes a working microphone without any alert', async () => {
    renderControls();

    await userEvent.click(screen.getByTestId('MicIcon'));

    expect(chime.toggleMute).toHaveBeenCalledTimes(1);
    expect(chime.audioVideo.startAudioInput).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('turns the camera on with the selected device', async () => {
    renderControls();

    await userEvent.click(screen.getByTestId('VideocamOffIcon'));

    expect(chime.audioVideo.startVideoInput).toHaveBeenCalledWith('cam-1');
    expect(chime.meetingManager.selectVideoInputDevice).toHaveBeenCalledWith('cam-1');
    expect(chime.audioVideo.startLocalVideoTile).toHaveBeenCalledTimes(1);
    expect(chime.localVideo.setIsVideoEnabled).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('turns an enabled camera off through the SDK toggle', async () => {
    chime.localVideo.isVideoEnabled = true;
    renderControls();

    await userEvent.click(screen.getByTestId('VideocamIcon'));

    expect(chime.localVideo.toggleVideo).toHaveBeenCalledTimes(1);
    expect(chime.audioVideo.startVideoInput).not.toHaveBeenCalled();
  });

  test('explains a blocked camera, leaves it off and reports the original error once', async () => {
    const error = browserDenial();
    chime.audioVideo.startVideoInput.mockRejectedValue(error);
    renderControls();

    await userEvent.click(screen.getByTestId('VideocamOffIcon'));

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Camera access is blocked, so the provider can't see you. Use the icon next to the web address to allow the camera for this site, then select Try again."
    );
    expect(chime.localVideo.setIsVideoEnabled).not.toHaveBeenCalled();
    expect(chime.audioVideo.startLocalVideoTile).not.toHaveBeenCalled();
    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
    expect(safelyCaptureException).toHaveBeenCalledWith(error, expect.objectContaining({ level: 'warning' }));

    // Retrying into the same failure keeps the alert without a duplicate report.
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(chime.audioVideo.startVideoInput).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
  });

  test('retries a failed microphone from its button instead of muting, and clears the alert on success', async () => {
    useVideoCallStore.setState({
      mediaInputFailures: { microphone: getMediaInputFailure(new NotReadableError(new Error('busy'))) },
    });
    renderControls();

    expect(screen.getByRole('alert').textContent).toContain("We couldn't turn on your microphone");
    expect(screen.queryByTestId('MicIcon')).toBeNull();

    await userEvent.click(screen.getByTestId('MicOffIcon'));

    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith('mic-1');
    expect(chime.toggleMute).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByTestId('MicIcon')).toBeTruthy();
  });

  test('reports a new microphone failure when a retry fails differently', async () => {
    useVideoCallStore.setState({
      mediaInputFailures: { microphone: getMediaInputFailure(new NotReadableError(new Error('busy'))) },
    });
    const error = browserDenial();
    chime.audioVideo.startAudioInput.mockRejectedValue(error);
    renderControls();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/Microphone access is blocked/)).toBeTruthy();
    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
    expect(safelyCaptureException).toHaveBeenCalledWith(error, expect.anything());
  });

  test('offers a reload instead of a retry for a blocked device in WebKit', async () => {
    vi.mocked(DefaultBrowserBehavior.prototype.hasWebKitWebRTC).mockReturnValue(true);
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload });
    useVideoCallStore.setState({ mediaInputFailures: { microphone: getMediaInputFailure(browserDenial()) } });
    renderControls();

    expect(screen.getByRole('alert').textContent).toContain('Reload this page and allow the microphone when asked.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Reload page' }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(chime.audioVideo.startAudioInput).not.toHaveBeenCalled();
  });

  test('treats in-app browsers on iOS as WebKit', () => {
    vi.mocked(DefaultBrowserBehavior.prototype.osName).mockReturnValue('iOS');
    useVideoCallStore.setState({ mediaInputFailures: { camera: getMediaInputFailure(browserDenial()) } });
    renderControls();

    expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  });

  test('hides a closed alert but keeps the failed microphone visible on its button', async () => {
    useVideoCallStore.setState({ mediaInputFailures: { microphone: getMediaInputFailure(browserDenial()) } });
    renderControls();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('MicOffIcon')).toBeTruthy();
  });

  test('brings back a closed alert when the failed button is tapped and the device still fails', async () => {
    useVideoCallStore.setState({ mediaInputFailures: { microphone: getMediaInputFailure(browserDenial()) } });
    chime.audioVideo.startAudioInput.mockRejectedValue(browserDenial());
    renderControls();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    await userEvent.click(screen.getByTestId('MicOffIcon'));

    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole('alert')).textContent).toContain('Microphone access is blocked');
  });

  test('retries a failed microphone when the settings close, so access allowed there reaches the call', async () => {
    useVideoCallStore.setState({ mediaInputFailures: { microphone: getMediaInputFailure(browserDenial()) } });
    renderControls();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    await openAndCloseSettings();

    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith('mic-1');
    await waitFor(() => expect(useVideoCallStore.getState().mediaInputFailures.microphone).toBeUndefined());
    expect(screen.getByTestId('MicIcon')).toBeTruthy();
  });

  test('leaves a working microphone alone when the settings close', async () => {
    renderControls();

    await openAndCloseSettings();

    expect(chime.audioVideo.startAudioInput).not.toHaveBeenCalled();
  });

  test('names the camera and microphone buttons by what a tap does', () => {
    renderControls();

    expect(screen.getByRole('button', { name: 'Turn camera on' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mute microphone' })).toBeTruthy();
  });

  test('names a failed device on its button, so it is still announced after the alert is closed', async () => {
    useVideoCallStore.setState({
      mediaInputFailures: {
        microphone: getMediaInputFailure(browserDenial()),
        camera: getMediaInputFailure(browserDenial()),
      },
    });
    renderControls();
    for (const closeButton of screen.getAllByRole('button', { name: 'Close' })) {
      await userEvent.click(closeButton);
    }
    expect(screen.queryByRole('alert')).toBeNull();

    expect(screen.getByRole('button', { name: 'Camera not working, try again' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Microphone not working, try again' }));

    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith('mic-1');
    expect(chime.toggleMute).not.toHaveBeenCalled();
  });

  test('shows a closed alert again when the same failure returns after the device recovered', async () => {
    chime.audioVideo.startVideoInput.mockRejectedValue(browserDenial());
    renderControls();
    await userEvent.click(screen.getByTestId('VideocamOffIcon'));
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();

    chime.audioVideo.startVideoInput.mockResolvedValue(undefined);
    await userEvent.click(screen.getByTestId('VideocamOffIcon'));
    await waitFor(() => expect(useVideoCallStore.getState().mediaInputFailures.camera).toBeUndefined());

    chime.audioVideo.startVideoInput.mockRejectedValue(browserDenial());
    await userEvent.click(screen.getByTestId('VideocamOffIcon'));

    expect((await screen.findByRole('alert')).textContent).toContain('Camera access is blocked');
  });
});
