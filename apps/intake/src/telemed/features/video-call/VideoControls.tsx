import CallEndIcon from '@mui/icons-material/CallEnd';
import MicIcon from '@mui/icons-material/Mic';
import MicOffIcon from '@mui/icons-material/MicOff';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import VideocamIcon from '@mui/icons-material/Videocam';
import VideocamOffIcon from '@mui/icons-material/VideocamOff';
import { Badge, Box } from '@mui/material';
import { palette } from '@theme/index';
import { useLocalVideo, useToggleLocalMute } from 'amazon-chime-sdk-component-library-react';
import { FC, ReactNode, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CallSettings } from 'src/telemed/components/CallSettings/CallSettings';
import { CallSettingsTooltip } from 'src/telemed/components/CallSettingsTooltip';
import { IconButtonContained } from 'src/telemed/components/IconButtonContained';
import { SideCardList } from 'src/telemed/components/SideCardList';
import { ConfirmEndCallDialog } from 'src/telemed/features/video-call/ConfirmEndCallDialog';
import { MediaInputFailure, MediaInputKind } from 'src/telemed/features/video-call/media-input-failure';
import { MediaInputFailureAlert } from 'src/telemed/features/video-call/MediaInputFailureAlert';
import { useLocalMediaInputs } from 'src/telemed/features/video-call/useLocalMediaInputs';
import { useVideoCallStore } from 'src/telemed/features/video-call/video-call.store';
import { CustomDialog } from 'ui-components/lib/components/intake/CustomDialog';
import { intakeFlowPageRoute } from '../../../App';
import { otherColors } from '../../../IntakeThemeProvider';
import { useIsMobile } from '../../hooks/useIsMobile';

const MEDIA_INPUT_KINDS: MediaInputKind[] = ['microphone', 'camera'];

const FailedDeviceBadge: FC<{ children: ReactNode }> = ({ children }) => (
  <Badge color="warning" variant="dot" overlap="circular">
    {children}
  </Badge>
);

export const VideoControls: FC = () => {
  const { toggleVideo, isVideoEnabled } = useLocalVideo();
  const { muted, toggleMute } = useToggleLocalMute();
  const { startMicrophone, startCamera } = useLocalMediaInputs();
  const mediaInputFailures = useVideoCallStore((state) => state.mediaInputFailures);
  const isMobile = useIsMobile();
  const location = useLocation();
  const isRegularParticipant = location.pathname === intakeFlowPageRoute.VideoCall.path;

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  // The failure the patient closed, per device. The store keeps the same object while that failure repeats and
  // replaces it once the device recovers, so a later failure shows again.
  const [dismissedFailures, setDismissedFailures] = useState<Partial<Record<MediaInputKind, MediaInputFailure>>>({});

  const microphoneFailure = mediaInputFailures.microphone;
  const cameraFailure = mediaInputFailures.camera;
  const cameraLabel = isVideoEnabled
    ? 'Turn camera off'
    : cameraFailure
    ? 'Camera not working, try again'
    : 'Turn camera on';
  const microphoneLabel = microphoneFailure
    ? 'Microphone not working, try again'
    : muted
    ? 'Unmute microphone'
    : 'Mute microphone';
  const visibleFailures = MEDIA_INPUT_KINDS.flatMap((kind) => {
    const failure = mediaInputFailures[kind];
    return failure && dismissedFailures[kind] !== failure ? [{ kind, failure }] : [];
  });

  // Retrying also brings back a closed alert, so a failure that repeats still says how to fix it.
  const retry = (kind: MediaInputKind): void => {
    setDismissedFailures(({ [kind]: _shownAgain, ...dismissed }) => dismissed);
    void (kind === 'microphone' ? startMicrophone() : startCamera());
  };

  const handleCameraClick = (): void => {
    if (isVideoEnabled) {
      void toggleVideo();
    } else {
      retry('camera');
    }
  };

  // A failed microphone is sending silence, so muting means nothing; the button retries instead.
  const handleMicrophoneClick = (): void => {
    if (microphoneFailure) {
      retry('microphone');
    } else {
      toggleMute();
    }
  };

  const handleTooltipClose = (): void => {
    setIsTooltipOpen(false);
  };

  const handleTooltipOpen = (): void => {
    setIsTooltipOpen(true);
  };

  const openSettings = (): void => {
    setIsSettingsOpen(true);
  };

  // The settings test the microphone with their own stream, so access allowed there only reaches the call on a retry.
  const closeSettings = (): void => {
    setIsSettingsOpen(false);
    if (microphoneFailure) {
      retry('microphone');
    }
  };

  const handleModalOpen = (): void => {
    setIsModalOpen(true);
  };

  return (
    <>
      {visibleFailures.length > 0 && (
        <Box
          sx={{
            backgroundColor: palette.primary.dark,
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            pt: 2,
            px: 2,
          }}
        >
          {visibleFailures.map(({ kind, failure }) => (
            <MediaInputFailureAlert
              key={kind}
              kind={kind}
              failure={failure}
              context="call"
              onRetry={() => retry(kind)}
              onClose={() => setDismissedFailures((dismissed) => ({ ...dismissed, [kind]: failure }))}
            />
          ))}
        </Box>
      )}
      <Box
        sx={{
          alignItems: 'center',
          backgroundColor: palette.primary.dark,
          display: 'flex',
          gap: 3,
          justifyContent: 'center',
          py: 2,
        }}
      >
        <IconButtonContained
          aria-label={cameraLabel}
          onClick={handleCameraClick}
          variant={isVideoEnabled ? undefined : 'disabled'}
        >
          {cameraFailure ? (
            <FailedDeviceBadge>
              <VideocamOffIcon sx={{ color: otherColors.white }} />
            </FailedDeviceBadge>
          ) : isVideoEnabled ? (
            <VideocamIcon sx={{ color: otherColors.white }} />
          ) : (
            <VideocamOffIcon sx={{ color: otherColors.white }} />
          )}
        </IconButtonContained>
        <IconButtonContained
          aria-label={microphoneLabel}
          onClick={handleMicrophoneClick}
          variant={!muted && !microphoneFailure ? undefined : 'disabled'}
        >
          {microphoneFailure ? (
            <FailedDeviceBadge>
              <MicOffIcon sx={{ color: otherColors.white }} />
            </FailedDeviceBadge>
          ) : !muted ? (
            <MicIcon sx={{ color: otherColors.white }} />
          ) : (
            <MicOffIcon sx={{ color: otherColors.white }} />
          )}
        </IconButtonContained>
        {isRegularParticipant && isMobile && (
          <IconButtonContained onClick={() => setIsMoreOpen(!isMoreOpen)} variant={isMoreOpen ? 'disabled' : undefined}>
            <MoreVertIcon sx={{ color: otherColors.white }} />
          </IconButtonContained>
        )}
        <CallSettingsTooltip
          isTooltipOpen={isTooltipOpen}
          handleTooltipOpen={handleTooltipOpen}
          handleTooltipClose={handleTooltipClose}
          openSettings={openSettings}
        />
        <IconButtonContained onClick={handleModalOpen} variant="error">
          <CallEndIcon sx={{ color: otherColors.white }} />
        </IconButtonContained>
      </Box>
      {isSettingsOpen && <CallSettings onClose={closeSettings} />}
      {isModalOpen && <ConfirmEndCallDialog openModal={isModalOpen} setOpenModal={setIsModalOpen} />}
      {isMoreOpen && (
        <CustomDialog open={isMoreOpen} onClose={() => setIsMoreOpen(false)}>
          <SideCardList isCardExpanded={true} />
        </CustomDialog>
      )}
    </>
  );
};
