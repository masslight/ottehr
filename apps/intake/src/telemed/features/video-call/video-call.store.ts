import type { MediaInputFailure, MediaInputKind } from 'src/telemed/features/video-call/media-input-failure';
import { zustandDevtools } from 'src/telemed/utils/zustandDevtools';
import { MeetingData } from 'utils/lib/types/data/telemed/join-call.types';
import { create } from 'zustand';

export interface VideoCallState {
  meetingData: MeetingData | null;
  // Microphone or camera failures in the current call, shown to the patient until a retry succeeds.
  mediaInputFailures: Partial<Record<MediaInputKind, MediaInputFailure>>;
}

const VIDEO_CALL_STATE_INITIAL: VideoCallState = {
  meetingData: null,
  mediaInputFailures: {},
};

export const useVideoCallStore = create<VideoCallState>()(() => ({
  ...VIDEO_CALL_STATE_INITIAL,
}));

zustandDevtools('Telemed video call', useVideoCallStore);
