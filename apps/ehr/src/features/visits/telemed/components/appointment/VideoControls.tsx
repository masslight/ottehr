import BlurOffIcon from '@mui/icons-material/BlurOff';
import BlurOnIcon from '@mui/icons-material/BlurOn';
import CallEndIcon from '@mui/icons-material/CallEnd';
import MicIcon from '@mui/icons-material/Mic';
import MicOffIcon from '@mui/icons-material/MicOff';
import ScreenShareIcon from '@mui/icons-material/ScreenShare';
import SettingsIcon from '@mui/icons-material/Settings';
import StopScreenShareIcon from '@mui/icons-material/StopScreenShare';
import VideocamIcon from '@mui/icons-material/Videocam';
import VideocamOffIcon from '@mui/icons-material/VideocamOff';
import { Box, Tooltip, useTheme } from '@mui/material';
import {
  useLocalVideo,
  useMeetingManager,
  useToggleLocalMute,
  useVideoInputs,
} from 'amazon-chime-sdk-component-library-react';
import { enqueueSnackbar } from 'notistack';
import { FC, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { IconButtonContained } from 'src/features/visits/shared/components/IconButtonContained';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { useApiClients } from 'src/hooks/useAppClients';
import { useApplyVirtualBackground } from '../../hooks/useApplyVirtualBackground';
import { useScreenShare } from '../../hooks/useScreenShare';
import { useVideoCallStore, VirtualBackgroundSetting } from '../../state/video-call/video-call.store';
import { CallSettings } from './CallSettings';

export const VideoControls: FC = () => {
  const theme = useTheme();

  const { oystehr } = useApiClients();
  const { encounter } = useAppointmentData();
  const { toggleVideo, isVideoEnabled } = useLocalVideo();
  const { muted, toggleMute } = useToggleLocalMute();
  const meetingManager = useMeetingManager();
  const { devices: videoDevices, selectedDevice: selectedVideoDevice } = useVideoInputs();
  const virtualBackground = useVideoCallStore((s) => s.virtualBackground);
  const { applyBackground, isBackgroundBlurSupported } = useApplyVirtualBackground();
  const screenShare = useScreenShare();

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isEndCallOpen, setIsEndCallOpen] = useState(false);

  const openSettings = (): void => {
    setIsSettingsOpen(true);
  };

  const closeSettings = (): void => {
    setIsSettingsOpen(false);
  };

  const handleToggleBlur = async (): Promise<void> => {
    if (!isBackgroundBlurSupported) return;
    const rawDeviceId =
      typeof selectedVideoDevice === 'string'
        ? selectedVideoDevice
        : (selectedVideoDevice as MediaDeviceInfo)?.deviceId || videoDevices[0]?.deviceId;
    if (!rawDeviceId) return;
    const newBg: VirtualBackgroundSetting = virtualBackground.mode === 'blur' ? { mode: 'none' } : { mode: 'blur' };
    useVideoCallStore.setState({ virtualBackground: newBg });
    await applyBackground(rawDeviceId, newBg);
  };

  const cleanup = async (): Promise<void> => {
    if (meetingManager) {
      await meetingManager.meetingSession?.deviceController.destroy().catch((error) => console.error(error));
      await meetingManager.leave().catch((error) => console.error(error));
    }
    useVideoCallStore.setState({ meetingData: null });
  };

  const disconnect = async (): Promise<void> => {
    if (!oystehr || !encounter.id) {
      // Throw so the confirmation dialog surfaces an error and keeps the dialog open, rather than silently
      // tearing down only the provider's side while the patient stays in the meeting.
      throw new Error('Unable to end the video call: the session is not ready yet. Please try again in a moment.');
    }
    // Immediately end the meeting for all participants. This also triggers the recording pipeline right away
    // instead of waiting for the room to time out. If endMeeting throws, we intentionally do NOT run cleanup():
    // the provider stays connected and can retry, instead of being told the call ended for everyone while the
    // patient is in fact still in the room.
    await oystehr.telemed.endMeeting({ encounterId: encounter.id });
    useVideoCallStore.setState((state) => ({ endedCallCount: state.endedCallCount + 1 }));
    await cleanup();
  };

  const confirmEndCall = async (): Promise<void> => {
    try {
      await disconnect();
      setIsEndCallOpen(false);
    } catch (error: unknown) {
      console.error(error);
      enqueueSnackbar('An error occurred. Please try again.', { variant: 'error' });
    }
  };

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
        }}
      >
        <IconButtonContained
          onClick={() => void handleToggleBlur()}
          variant={virtualBackground.mode === 'blur' ? 'primary' : 'primary.lighter'}
          disabled={!isBackgroundBlurSupported}
        >
          {virtualBackground.mode === 'blur' ? (
            <BlurOffIcon sx={{ color: theme.palette.primary.contrastText }} />
          ) : (
            <BlurOnIcon sx={{ color: theme.palette.primary.contrastText }} />
          )}
        </IconButtonContained>
        {screenShare.isSupported && (
          <Tooltip title={screenShare.isSharing ? 'Stop sharing' : 'Share screen'}>
            <IconButtonContained
              aria-label={screenShare.isSharing ? 'Stop sharing' : 'Share screen'}
              onClick={() => void screenShare.toggle()}
              variant={screenShare.isSharing || screenShare.isLoading ? 'primary' : 'primary.lighter'}
              data-testid={dataTestIds.telemedEhrFlow.shareScreenButton}
            >
              {screenShare.isSharing ? (
                <StopScreenShareIcon sx={{ color: theme.palette.primary.contrastText }} />
              ) : (
                <ScreenShareIcon sx={{ color: theme.palette.primary.contrastText }} />
              )}
            </IconButtonContained>
          </Tooltip>
        )}
        <IconButtonContained onClick={toggleVideo} variant="primary.lighter">
          {isVideoEnabled ? (
            <VideocamIcon sx={{ color: theme.palette.primary.contrastText }} />
          ) : (
            <VideocamOffIcon sx={{ color: theme.palette.primary.contrastText }} />
          )}
        </IconButtonContained>
        <IconButtonContained onClick={toggleMute} variant="primary.lighter">
          {!muted ? (
            <MicIcon sx={{ color: theme.palette.primary.contrastText }} />
          ) : (
            <MicOffIcon sx={{ color: theme.palette.primary.contrastText }} />
          )}
        </IconButtonContained>
        <IconButtonContained onClick={openSettings} variant="primary.lighter">
          <SettingsIcon sx={{ color: theme.palette.primary.contrastText }} />
        </IconButtonContained>
        <IconButtonContained onClick={() => setIsEndCallOpen(true)} variant="error">
          <CallEndIcon
            sx={{ color: theme.palette.primary.contrastText }}
            data-testid={dataTestIds.telemedEhrFlow.endVideoCallButton}
          />
        </IconButtonContained>
      </Box>
      <AppDialog
        variant="destructive"
        open={isEndCallOpen}
        onClose={() => setIsEndCallOpen(false)}
        title="Do you want to end video call with the patient?"
        primary={{ label: 'End Video Call', onClick: confirmEndCall }}
      >
        This will permanently end the meeting for all participants and cannot be undone.
      </AppDialog>
      {isSettingsOpen && <CallSettings onClose={closeSettings} />}
    </>
  );
};
