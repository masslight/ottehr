import ScreenShareIcon from '@mui/icons-material/ScreenShare';
import { Box, Button, Typography } from '@mui/material';
import { useContentShareControls } from 'amazon-chime-sdk-component-library-react';
import { FC } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';

export const ScreenShareBanner: FC = () => {
  const { isLocalUserSharing, toggleContentShare } = useContentShareControls();

  if (!isLocalUserSharing) {
    return null;
  }

  return (
    <Box
      role="status"
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: 1.5,
        px: 2,
        py: 0.5,
        color: 'white',
      }}
      data-testid={dataTestIds.telemedEhrFlow.screenShareBanner}
    >
      <ScreenShareIcon fontSize="small" />
      <Typography sx={{ fontSize: '14px' }}>You are sharing your screen</Typography>
      <Button
        size="small"
        variant="outlined"
        onClick={() => void toggleContentShare().catch((error) => console.error(error))}
        sx={{
          color: 'white',
          borderColor: 'rgba(255, 255, 255, 0.5)',
          borderRadius: 4,
          textTransform: 'none',
          '&:hover': { borderColor: 'white' },
        }}
        data-testid={dataTestIds.telemedEhrFlow.stopScreenShareButton}
      >
        Stop sharing
      </Button>
    </Box>
  );
};
