import { useContentShareControls } from 'amazon-chime-sdk-component-library-react';
import { enqueueSnackbar } from 'notistack';
import { useCallback, useEffect, useRef } from 'react';

const SHARE_FAILED_MESSAGE = 'Unable to share your screen. Please try again.';

const isScreenCaptureSupported = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

export const useScreenShare = (): {
  isSupported: boolean;
  isSharing: boolean;
  isLoading: boolean;
  toggle: () => Promise<void>;
} => {
  const { toggleContentShare, isLocalUserSharing, isLocalShareLoading } = useContentShareControls();
  const isStartPending = useRef(false);

  // The SDK resets silently when the meeting rejects the share after the screen was picked,
  // so a start that ends without ever sharing has to be reported here.
  useEffect(() => {
    if (!isStartPending.current) {
      return;
    }

    if (isLocalUserSharing) {
      isStartPending.current = false;
    } else if (!isLocalShareLoading) {
      isStartPending.current = false;
      enqueueSnackbar(SHARE_FAILED_MESSAGE, { variant: 'error' });
    }
  }, [isLocalUserSharing, isLocalShareLoading]);

  const toggle = useCallback(async (): Promise<void> => {
    isStartPending.current = !isLocalUserSharing && !isLocalShareLoading;

    try {
      await toggleContentShare();
    } catch (error: unknown) {
      isStartPending.current = false;
      // The provider dismissed the browser's screen picker or denied the permission.
      if (error instanceof Error && error.name === 'NotAllowedError') {
        return;
      }

      console.error(error);
      enqueueSnackbar(SHARE_FAILED_MESSAGE, { variant: 'error' });
    }
  }, [toggleContentShare, isLocalUserSharing, isLocalShareLoading]);

  return {
    isSupported: isScreenCaptureSupported(),
    isSharing: isLocalUserSharing,
    isLoading: isLocalShareLoading,
    toggle,
  };
};
