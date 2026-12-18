import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import { Box, Divider, Tooltip, Typography, useTheme } from '@mui/material';
import {
  ContentShare,
  LocalVideo,
  RemoteVideo,
  useContentShareState,
  useLocalVideo,
  useRemoteVideoTileState,
  useRosterState,
} from 'amazon-chime-sdk-component-library-react';
import { RosterAttendeeType } from 'amazon-chime-sdk-component-library-react/lib/types';
import { DefaultModality } from 'amazon-chime-sdk-js';
import { FC, useEffect, useMemo, useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { IconButtonContained } from 'src/features/visits/shared/components/IconButtonContained';
import { getSelectors } from 'utils/lib/store';
import { isRecordingBotParticipant } from 'utils/lib/telemed/recording.helpers';
import { selectActiveParticipant } from 'utils/lib/telemed/video-room';
import { useVideoCallStore } from '../../state/video-call/video-call.store';
import { ScreenShareBanner } from './ScreenShareBanner';
import { VideoControls } from './VideoControls';
import { useVideoMinimized } from './videoLayoutContext';
import { VideoTimer } from './VideoTimer';

type Participant = RosterAttendeeType & {
  tileId?: number;
};

export const VideoRoom: FC = () => {
  const theme = useTheme();
  const { isMinimized, expand } = useVideoMinimized();
  const { attendeeIdToTileId } = useRemoteVideoTileState();
  const { isVideoEnabled } = useLocalVideo();
  const { roster } = useRosterState();
  const { tiles: contentTileIds, tileIdToAttendeeId } = useContentShareState();
  const videoCallState = getSelectors(useVideoCallStore, ['meetingData']);

  const [activeParticipant, setActiveParticipant] = useState<null | Participant>(null);
  const localAttendeeId = (videoCallState.meetingData?.Attendee as { AttendeeId?: string } | undefined)?.AttendeeId;

  const participants = useMemo<Participant[]>(() => {
    return Object.keys(roster)
      .filter(
        (participantId) =>
          participantId !== localAttendeeId && !isRecordingBotParticipant(roster[participantId].externalUserId)
      )
      .map((participantId) => ({
        ...roster[participantId],
        tileId: attendeeIdToTileId[participantId],
      }));
  }, [roster, localAttendeeId, attendeeIdToTileId]);

  useEffect(() => {
    setActiveParticipant((currentActiveParticipant) => selectActiveParticipant(participants, currentActiveParticipant));
  }, [participants]);

  const remoteContentTileIds = contentTileIds.filter((tileId) => {
    const sharingAttendeeId = tileIdToAttendeeId[tileId.toString()];
    return !sharingAttendeeId || new DefaultModality(sharingAttendeeId).base() !== localAttendeeId;
  });
  const contentTileId: number | undefined = remoteContentTileIds[remoteContentTileIds.length - 1];
  const mainParticipant = contentTileId === undefined ? activeParticipant : null;

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        height: '100%',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
        }}
      >
        {!isMinimized && <ScreenShareBanner />}
        <Box
          sx={{ display: isMinimized ? 'none' : 'flex', padding: 1, gap: 1, flex: 1, minHeight: 0 }}
          data-testid={dataTestIds.telemedEhrFlow.videoTiles}
        >
          <Box
            sx={{
              color: 'white',
              width: '100%',
              overflow: 'hidden',
              display: 'flex',
              gap: 1,
            }}
          >
            {(contentTileId !== undefined || mainParticipant) && (
              <Box
                sx={{
                  height: '100%',
                  overflow: 'hidden',
                  position: 'relative',
                  width: '100%',
                  backgroundColor: theme.palette.primary.dark,
                  borderRadius: 2,
                }}
              >
                {contentTileId !== undefined ? (
                  <ContentShare tileId={contentTileId} />
                ) : (
                  mainParticipant?.tileId && <RemoteVideo tileId={mainParticipant.tileId} />
                )}
              </Box>
            )}
          </Box>
          <Box
            sx={{
              color: 'white',
              minWidth: '20%',
              display: 'grid',
              gridAutoColumns: '1fr',
              rowGap: 1,
              alignContent: 'start',
            }}
          >
            <Box
              sx={{
                aspectRatio: '1/1',
                backgroundColor: theme.palette.primary.dark,
                borderRadius: '8px',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              {isVideoEnabled && <LocalVideo />}
              <Box
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  height: 34,
                  width: '100%',
                  backgroundImage: 'linear-gradient(rgba(0,0,0,0.7), rgba(0,0,0,0))',
                  pt: '10px',
                  pl: '10px',
                }}
              >
                <Typography sx={{ fontWeight: 500, fontSize: '14px' }}>You</Typography>
              </Box>
            </Box>
            {participants
              .filter((participant) => participant.chimeAttendeeId !== mainParticipant?.chimeAttendeeId)
              .map((participant) => (
                <Box
                  key={participant.chimeAttendeeId}
                  sx={{
                    aspectRatio: '1/1',
                    backgroundColor: theme.palette.primary.dark,
                    borderRadius: '8px',
                    overflow: 'hidden',
                    position: 'relative',
                    cursor: participant.tileId ? 'pointer' : 'auto',
                  }}
                >
                  {participant.tileId && (
                    <RemoteVideo
                      onClick={() => {
                        setActiveParticipant(participant);
                      }}
                      tileId={participant.tileId}
                    />
                  )}
                </Box>
              ))}
          </Box>
        </Box>
        {isMinimized ? (
          <Box
            className="handle"
            sx={{
              backgroundColor: theme.palette.primary.dark,
              color: theme.palette.primary.contrastText,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              pl: 1,
              pr: 1.5,
              py: 1,
              cursor: 'move',
            }}
          >
            <DragIndicatorIcon sx={{ opacity: 0.7 }} />
            <VideoTimer compact />
            <VideoControls />
            <Divider orientation="vertical" flexItem sx={{ borderColor: 'rgba(255, 255, 255, 0.2)' }} />
            <Tooltip title="Show video">
              <IconButtonContained
                variant="primary.lighter"
                onClick={expand}
                aria-label="Show video"
                data-testid={dataTestIds.telemedEhrFlow.expandVideoCallButton}
              >
                <KeyboardArrowUpIcon sx={{ color: theme.palette.primary.contrastText }} />
              </IconButtonContained>
            </Tooltip>
          </Box>
        ) : (
          <Box
            sx={{
              backgroundColor: theme.palette.primary.dark,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              px: 2,
              py: 1,
            }}
          >
            <VideoTimer />
            <VideoControls />
          </Box>
        )}
      </Box>
    </Box>
  );
};
