import {
  MeetingStatus,
  useAudioInputs,
  useAudioVideo,
  useLocalVideo,
  useMeetingManager,
  useMeetingStatus,
  useVideoInputs,
} from 'amazon-chime-sdk-component-library-react';
import { useCallback } from 'react';
import { useCallSettingsStore } from 'src/telemed/features/video-call/call-settings.store';
import {
  getMediaInputFailure,
  MediaInputKind,
  reportMediaInputFailure,
  resolveMediaInputDevice,
} from 'src/telemed/features/video-call/media-input-failure';
import { useVideoCallStore } from 'src/telemed/features/video-call/video-call.store';
import { getSelectors } from 'utils/lib/store';

const recordFailure = (kind: MediaInputKind, error: unknown): void => {
  const failure = getMediaInputFailure(error);
  // Retries and effect re-runs often hit the same failure again; it is already shown and reported.
  if (useVideoCallStore.getState().mediaInputFailures[kind]?.signature === failure.signature) {
    return;
  }
  useVideoCallStore.setState((state) => ({ mediaInputFailures: { ...state.mediaInputFailures, [kind]: failure } }));
  reportMediaInputFailure(kind, failure, error, 'call');
};

const clearFailure = (kind: MediaInputKind): void => {
  if (!useVideoCallStore.getState().mediaInputFailures[kind]) {
    return;
  }
  useVideoCallStore.setState((state) => {
    const { [kind]: _cleared, ...mediaInputFailures } = state.mediaInputFailures;
    return { mediaInputFailures };
  });
};

// Starts the patient's microphone and camera independently. Neither function rejects: a failure is recorded in the
// video call store for the controls to show, and the call carries on with the other device.
export const useLocalMediaInputs = (): {
  startMicrophone: () => Promise<void>;
  startCamera: () => Promise<void>;
} => {
  const audioVideo = useAudioVideo();
  const meetingManager = useMeetingManager();
  const meetingStatus = useMeetingStatus();
  const { devices: audioInputs, selectedDevice: selectedAudioDevice } = useAudioInputs();
  const { devices: videoInputs, selectedDevice: selectedVideoDevice } = useVideoInputs();
  const { isVideoEnabled, setIsVideoEnabled, hasReachedVideoLimit, toggleVideo } = useLocalVideo();
  const { audioInput, videoInput } = getSelectors(useCallSettingsStore, ['audioInput', 'videoInput']);
  // Asking for the browser's default microphone can show a permission prompt, so wait until the call is connected.
  const isConnected = meetingStatus === MeetingStatus.Succeeded;

  const startMicrophone = useCallback(async (): Promise<void> => {
    const device = resolveMediaInputDevice(audioInput, audioInputs, selectedAudioDevice, isConnected);
    if (!audioVideo || !device) {
      return;
    }
    try {
      await audioVideo.startAudioInput(device);
      clearFailure('microphone');
    } catch (error) {
      recordFailure('microphone', error);
    }
  }, [audioVideo, audioInput, audioInputs, selectedAudioDevice, isConnected]);

  const startCamera = useCallback(async (): Promise<void> => {
    const device = resolveMediaInputDevice(videoInput, videoInputs, selectedVideoDevice, true);
    if (!audioVideo || !device || (!isVideoEnabled && hasReachedVideoLimit)) {
      return;
    }
    try {
      await audioVideo.startVideoInput(device);
    } catch (error) {
      recordFailure('camera', error);
      // The SDK releases the previous camera before trying a new one, so there is nothing left to show.
      if (isVideoEnabled) {
        await toggleVideo();
      }
      return;
    }
    clearFailure('camera');
    if (typeof device === 'string') {
      meetingManager.selectVideoInputDevice(device);
    }
    if (!isVideoEnabled) {
      audioVideo.startLocalVideoTile();
      setIsVideoEnabled(true);
    }
  }, [
    audioVideo,
    meetingManager,
    videoInput,
    videoInputs,
    selectedVideoDevice,
    isVideoEnabled,
    setIsVideoEnabled,
    hasReachedVideoLimit,
    toggleVideo,
  ]);

  return { startMicrophone, startCamera };
};
