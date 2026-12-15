import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import PictureInPictureIcon from '@mui/icons-material/PictureInPicture';
import PushPinIcon from '@mui/icons-material/PushPin';
import { Box, Card, Container, Dialog, Divider, PaperProps, Tooltip, useTheme } from '@mui/material';
import { FC, PropsWithChildren, useRef, useState } from 'react';
import Draggable from 'react-draggable';
import { dataTestIds } from 'src/constants/data-test-ids';
import { VirtualAppointmentFooter } from 'src/features/visits/in-person/components/VirtualAppointmentFooter';
import { IconButtonContained } from 'src/features/visits/shared/components/IconButtonContained';
import { VideoMinimizedContext } from './videoLayoutContext';
import { VideoProviderReminderPopover } from './VideoProviderReminderPopover';

type LayoutType = 'pip' | 'pinned' | 'fullscreen' | 'minimized';

const PaperComponent: FC<PaperProps> = (props) => {
  const nodeRef = useRef(null);

  return (
    <Draggable
      nodeRef={nodeRef}
      handle=".handle"
      cancel="button, input, label"
      bounds="parent"
      defaultPosition={{ x: 350 / 2, y: 260 + 24 - window.innerHeight / 2 }}
    >
      <Card
        ref={nodeRef}
        {...props}
        sx={{ borderRadius: 2, height: '400px', width: '640px', display: 'flex', flexDirection: 'column' }}
      ></Card>
    </Draggable>
  );
};

export const VideoChatLayout: FC<PropsWithChildren> = ({ children }) => {
  const [type, setType] = useState<LayoutType>('pip');

  if (type === 'pip' || type === 'minimized') {
    const isMinimized = type === 'minimized';
    return (
      <Dialog
        open={true}
        hideBackdrop
        disableEnforceFocus
        disableScrollLock
        maxWidth={false}
        style={{ pointerEvents: 'none' }}
        PaperProps={{
          style: { pointerEvents: 'auto', ...(isMinimized && { height: 'auto', width: 'auto' }) },
        }}
        PaperComponent={PaperComponent}
      >
        <VideoMinimizedContext.Provider value={isMinimized ? () => setType('pip') : null}>
          <VideoRoomContainer type={type} setType={setType}>
            {children}
          </VideoRoomContainer>
        </VideoMinimizedContext.Provider>
      </Dialog>
    );
  }

  if (type === 'fullscreen') {
    return (
      <Dialog fullScreen open={true}>
        <Box
          sx={{
            display: 'flex',
            flex: 1,
          }}
        >
          <VideoRoomContainer type={type} setType={setType}>
            {children}
          </VideoRoomContainer>
        </Box>
        <Divider />
        <VirtualAppointmentFooter />
      </Dialog>
    );
  }

  return (
    <Container maxWidth="sm" sx={{ mb: 3 }}>
      <Card elevation={0} sx={{ borderRadius: 2 }}>
        <VideoRoomContainer type={type} setType={setType}>
          <Box sx={{ height: '400px' }}>{children}</Box>
        </VideoRoomContainer>
      </Card>
    </Container>
  );
};

const VideoRoomContainer: FC<
  PropsWithChildren<{
    type: LayoutType;
    setType: (type: LayoutType) => void;
  }>
> = (props) => {
  const { type, setType, children } = props;

  const theme = useTheme();

  return (
    <Box
      sx={{
        backgroundColor: theme.palette.primary.dark,
        color: 'white',
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
      }}
      data-testid={dataTestIds.telemedEhrFlow.videoRoomContainer}
    >
      <Box
        sx={{
          py: 1,
          px: 2,
          display: type === 'minimized' ? 'none' : 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          cursor: type === 'pip' ? 'move' : 'default',
        }}
        className="handle"
      >
        <Box sx={{ display: 'flex', gap: 1 }}>
          <IconButtonContained
            size="small"
            variant={type === 'pip' ? 'disabled' : undefined}
            onClick={() => setType('pip')}
            sx={{
              color: type === 'pip' ? theme.palette.primary.dark : theme.palette.primary.contrastText,
            }}
          >
            <PictureInPictureIcon fontSize="small" />
          </IconButtonContained>
          <IconButtonContained
            size="small"
            variant={type === 'pinned' ? 'disabled' : undefined}
            onClick={() => setType('pinned')}
            sx={{
              color: type === 'pinned' ? theme.palette.primary.dark : theme.palette.primary.contrastText,
            }}
          >
            <PushPinIcon data-testid={dataTestIds.telemedEhrFlow.pinVideoCallButton} fontSize="small" />
          </IconButtonContained>
          <IconButtonContained
            size="small"
            variant={type === 'fullscreen' ? 'disabled' : undefined}
            onClick={() => setType('fullscreen')}
            sx={{
              color: type === 'fullscreen' ? theme.palette.primary.dark : theme.palette.primary.contrastText,
            }}
          >
            <OpenInFullIcon fontSize="small" />
          </IconButtonContained>
          <Tooltip title="Hide video">
            <IconButtonContained
              size="small"
              onClick={() => setType('minimized')}
              aria-label="Hide video"
              data-testid={dataTestIds.telemedEhrFlow.minimizeVideoCallButton}
              sx={{ color: theme.palette.primary.contrastText, p: '3px' }}
            >
              <KeyboardArrowDownIcon />
            </IconButtonContained>
          </Tooltip>
        </Box>

        <VideoProviderReminderPopover />
      </Box>

      <Box sx={{ backgroundColor: theme.palette.primary.dark, flex: 1, minHeight: 0, display: 'flex' }}>{children}</Box>
    </Box>
  );
};
