import { render, waitFor } from '@testing-library/react';
import { MeetingStatus } from 'amazon-chime-sdk-component-library-react';
import { NotReadableError, PermissionDeniedError } from 'amazon-chime-sdk-js';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import { MeetingData } from 'utils/lib/types/data/telemed/join-call.types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useCallSettingsStore } from '../../src/telemed/features/video-call/call-settings.store';
import { resetMediaInputFailureReports } from '../../src/telemed/features/video-call/media-input-failure';
import { useVideoCallStore } from '../../src/telemed/features/video-call/video-call.store';
import VideoChatPage from '../../src/telemed/pages/VideoChatPage';

const chime = vi.hoisted(() => ({
  audioVideo: {
    startAudioInput: vi.fn(),
    startVideoInput: vi.fn(),
    startLocalVideoTile: vi.fn(),
    stopAudioInput: vi.fn(),
    stopVideoInput: vi.fn(),
    chooseAudioOutput: vi.fn(),
    bindAudioElement: vi.fn(),
  },
  meetingManager: { selectVideoInputDevice: vi.fn(), join: vi.fn(), start: vi.fn(), leave: vi.fn() },
  meetingStatus: 1,
  audioInputs: { devices: [{ deviceId: 'mic-1', label: 'Mic' }], selectedDevice: 'mic-1' as string | undefined },
  videoInputs: { devices: [{ deviceId: 'cam-1', label: 'Camera' }], selectedDevice: 'cam-1' as string | undefined },
  localVideo: { isVideoEnabled: true, setIsVideoEnabled: vi.fn(), hasReachedVideoLimit: false, toggleVideo: vi.fn() },
}));

vi.mock('amazon-chime-sdk-component-library-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('amazon-chime-sdk-component-library-react')>();
  return {
    ...actual,
    MeetingProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    GlobalStyles: () => null,
    useAudioVideo: () => chime.audioVideo,
    useMeetingManager: () => chime.meetingManager,
    useMeetingStatus: () => chime.meetingStatus,
    useAudioInputs: () => chime.audioInputs,
    useVideoInputs: () => chime.videoInputs,
    useLocalVideo: () => chime.localVideo,
  };
});

vi.mock('utils/lib/frontend/sentry', () => ({ safelyCaptureException: vi.fn() }));
vi.mock('src/App', () => ({
  intakeFlowPageRoute: {
    VideoCall: { path: '/video-call' },
    CallEnded: { path: '/call-ended' },
    InvitedCallEnded: { path: '/invited-call-ended' },
    Homepage: { path: '/home' },
  },
}));
vi.mock('src/telemed/features/video-call/video-call.queries', () => ({ useJoinCall: () => ({}) }));
vi.mock('src/telemed/utils/getOystehrAPI', () => ({ useOystehrAPIClient: () => null }));
vi.mock('src/telemed/features/video-call/VideoRoom', () => ({ VideoRoom: () => <div>video room</div> }));
vi.mock('src/telemed/components/CallSideCard', () => ({ CallSideCard: () => null }));
vi.mock('src/telemed/hooks/useIsMobile', () => ({ useIsMobile: () => true }));
vi.mock('src/telemed/features/common/CustomContainer', () => ({
  CustomContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const renderPage = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter initialEntries={['/video-call']}>
      <VideoChatPage />
    </MemoryRouter>
  );

const failures = (): ReturnType<typeof useVideoCallStore.getState>['mediaInputFailures'] =>
  useVideoCallStore.getState().mediaInputFailures;

describe('VideoChatPage media inputs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chime.meetingStatus = MeetingStatus.Succeeded;
    chime.audioInputs = { devices: [{ deviceId: 'mic-1', label: 'Mic' }], selectedDevice: 'mic-1' };
    chime.videoInputs = { devices: [{ deviceId: 'cam-1', label: 'Camera' }], selectedDevice: 'cam-1' };
    chime.localVideo.isVideoEnabled = true;
    chime.audioVideo.startAudioInput.mockResolvedValue(undefined);
    chime.audioVideo.startVideoInput.mockResolvedValue(undefined);
    chime.audioVideo.chooseAudioOutput.mockResolvedValue(undefined);
    useCallSettingsStore.setState({ videoInput: '', audioInput: '', audioOutput: '' });
    useVideoCallStore.setState({ meetingData: {} as MeetingData, mediaInputFailures: {} });
    resetMediaInputFailureReports();
  });

  test('starts the camera and microphone and records no failure', async () => {
    useCallSettingsStore.setState({ audioOutput: 'speaker-1' });
    renderPage();

    await waitFor(() => expect(chime.audioVideo.chooseAudioOutput).toHaveBeenCalledWith('speaker-1'));
    expect(chime.audioVideo.startVideoInput).toHaveBeenCalledTimes(1);
    expect(chime.audioVideo.startVideoInput).toHaveBeenCalledWith('cam-1');
    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledTimes(1);
    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith('mic-1');
    expect(failures()).toEqual({});
    expect(safelyCaptureException).not.toHaveBeenCalled();
  });

  test('still starts the microphone when the camera fails, and turns the camera off', async () => {
    chime.audioVideo.startVideoInput.mockRejectedValue(new NotReadableError(new Error('camera in use')));
    renderPage();

    await waitFor(() => expect(failures().camera?.reason).toBe('unavailable'));
    expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith('mic-1');
    expect(failures().microphone).toBeUndefined();
    expect(chime.localVideo.toggleVideo).toHaveBeenCalledTimes(1);
  });

  test('still starts the camera when the microphone fails', async () => {
    chime.audioVideo.startAudioInput.mockRejectedValue(
      new PermissionDeniedError(
        new DOMException('Permission denied', 'NotAllowedError'),
        'Permission denied by browser'
      )
    );
    renderPage();

    await waitFor(() => expect(failures().microphone?.reason).toBe('blocked'));
    expect(chime.audioVideo.startVideoInput).toHaveBeenCalledWith('cam-1');
    expect(failures().camera).toBeUndefined();
    expect(chime.localVideo.toggleVideo).not.toHaveBeenCalled();
    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
  });

  test("asks for the browser's default microphone once connected when device IDs are hidden", async () => {
    chime.audioInputs = { devices: [{ deviceId: '', label: '' }], selectedDevice: '' };
    chime.localVideo.isVideoEnabled = false;
    renderPage();

    await waitFor(() => expect(chime.audioVideo.startAudioInput).toHaveBeenCalledWith({}));
  });

  test('does not ask for a default microphone before the call connects', async () => {
    chime.meetingStatus = MeetingStatus.Loading;
    chime.audioInputs = { devices: [{ deviceId: '', label: '' }], selectedDevice: '' };
    chime.localVideo.isVideoEnabled = false;
    renderPage();

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chime.audioVideo.startAudioInput).not.toHaveBeenCalled();
  });
});
