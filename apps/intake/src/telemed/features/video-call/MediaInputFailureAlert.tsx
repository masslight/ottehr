import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, IconButton } from '@mui/material';
import { DefaultBrowserBehavior } from 'amazon-chime-sdk-js';
import { FC, useMemo } from 'react';
import {
  getMediaInputFailureMessage,
  MediaInputContext,
  MediaInputFailure,
  MediaInputKind,
} from 'src/telemed/features/video-call/media-input-failure';

interface MediaInputFailureAlertProps {
  kind: MediaInputKind;
  failure: MediaInputFailure;
  context: MediaInputContext;
  onRetry: () => void;
  onClose?: () => void;
}

export const MediaInputFailureAlert: FC<MediaInputFailureAlertProps> = ({
  kind,
  failure,
  context,
  onRetry,
  onClose,
}) => {
  const isWebKit = useMemo(() => {
    const browser = new DefaultBrowserBehavior();
    // Every iOS browser runs on WebKit, including in-app browsers the SDK doesn't list by name.
    return browser.hasWebKitWebRTC() || browser.osName() === 'iOS';
  }, []);
  const { text, action } = getMediaInputFailureMessage({ kind, reason: failure.reason, context, isWebKit });

  // The recovery button sits under the text so narrow containers (the in-call video column) keep the text readable.
  return (
    <Alert
      severity="error"
      action={
        onClose && (
          <IconButton aria-label="Close" color="inherit" size="small" onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )
      }
    >
      {text}
      <Box sx={{ mt: 1 }}>
        <Button
          color="inherit"
          size="small"
          variant="outlined"
          onClick={action === 'reload' ? () => window.location.reload() : onRetry}
        >
          {action === 'reload' ? 'Reload page' : 'Try again'}
        </Button>
      </Box>
    </Alert>
  );
};
