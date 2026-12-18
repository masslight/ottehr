import { Box, Typography, useTheme } from '@mui/material';
import {
  LocalVideo,
  RemoteVideo,
  RosterAttendeeType,
  useContentShareState,
  useLocalVideo,
  useRemoteVideoTileState,
  useRosterState,
} from 'amazon-chime-sdk-component-library-react';
import { FC, useEffect, useMemo, useState } from 'react';
import { SharedScreenView } from 'src/telemed/features/video-call/SharedScreenView';
import { useVideoCallStore } from 'src/telemed/features/video-call/video-call.store';
import { VideoControls } from 'src/telemed/features/video-call/VideoControls';
import { getSelectors } from 'utils/lib/store';
import { isRecordingBotParticipant } from 'utils/lib/telemed/recording.helpers';
import { selectActiveParticipant } from 'utils/lib/telemed/video-room';
import { useIsMobile } from '../../hooks/useIsMobile';

type Participant = RosterAttendeeType & {
  tileId?: number;
};

export const VideoRoom: FC = () => {
  const theme = useTheme();
  const { attendeeIdToTileId } = useRemoteVideoTileState();
  const { isVideoEnabled } = useLocalVideo();
  const { roster } = useRosterState();
  const { tiles: contentTileIds } = useContentShareState();
  const videoCallState = getSelectors(useVideoCallStore, ['meetingData']);
  const isMobile = useIsMobile();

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

  const contentTileId: number | undefined = contentTileIds[contentTileIds.length - 1];
  const mainParticipant = contentTileId === undefined ? activeParticipant : null;

  return (
    <Box sx={{ position: 'relative', width: '100%', height: isMobile ? '100vh' : 'auto' }}>
      <Box
        key="video-room"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          borderRadius: isMobile ? '0px' : '8px',
          overflow: 'hidden',
          height: '100%',
        }}
      >
        <Box
          sx={{
            position: 'relative',
            backgroundColor: theme.palette.primary.dark,
            height: isMobile ? '100%' : '600px',
            flex: isMobile ? 1 : undefined,
            color: 'white',
          }}
        >
          {(contentTileId !== undefined || mainParticipant) && (
            <Box
              sx={{
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                width: '100%',
                flex: isMobile ? 1 : undefined,
              }}
            >
              {contentTileId !== undefined ? (
                <SharedScreenView tileId={contentTileId} />
              ) : (
                mainParticipant?.tileId && <RemoteVideo tileId={mainParticipant.tileId} />
              )}
            </Box>
          )}

          <Box
            sx={{
              position: 'absolute',
              display: 'flex',
              flexDirection: isMobile ? 'row' : 'column',
              gap: 2,
              ...(isMobile
                ? { left: 16, right: 16, bottom: 16, overflowX: 'auto' }
                : {
                    right: 16,
                    top: 16,
                  }),
            }}
          >
            <Box
              sx={{
                position: 'relative',
                width: isMobile ? 120 : 150,
                height: isMobile ? 120 : 150,
                flexShrink: 0,
                borderRadius: '8px',
                overflow: 'hidden',
                color: 'white',
                zIndex: 2,
                border: '1px solid #fff',
                backgroundColor: theme.palette.secondary.main,
              }}
            >
              {isVideoEnabled && <LocalVideo />}
              <Box
                sx={{
                  position: 'absolute',
                  display: 'flex',
                  alignItems: 'end',
                  bottom: 0,
                  left: 0,
                  height: 34,
                  width: '100%',
                  backgroundImage: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.7))',
                  pb: 1,
                  pl: 1,
                }}
              >
                <Typography sx={{ fontWeight: 700, fontSize: '14px' }}>You</Typography>
              </Box>
            </Box>

            {participants
              .filter((participant) => participant.chimeAttendeeId !== mainParticipant?.chimeAttendeeId)
              .map((participant) => (
                <Box
                  key={participant.chimeAttendeeId}
                  sx={{
                    width: isMobile ? 120 : 150,
                    height: isMobile ? 120 : 150,
                    flexShrink: 0,
                    borderRadius: '8px',
                    overflow: 'hidden',
                    color: 'white',
                    zIndex: 2,
                    border: '1px solid #fff',
                    backgroundColor: theme.palette.secondary.main,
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

        <Box>
          <VideoControls />
        </Box>
      </Box>
    </Box>
  );
};
