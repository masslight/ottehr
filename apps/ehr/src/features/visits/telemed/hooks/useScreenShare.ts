import { useContentShareControls } from 'amazon-chime-sdk-component-library-react';
import { enqueueSnackbar } from 'notistack';
import { useCallback, useEffect, useRef } from 'react';

const SHARE_FAILED_MESSAGE = 'Unable to share your screen. Please try again.';

const DISPLAY_MEDIA_OPTIONS = {
  video: { frameRate: { max: 15 } },
  audio: false,
  selfBrowserSurface: 'include',
} as DisplayMediaStreamOptions;

const isScreenCaptureSupported = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

let openPicker: { isCancelled: boolean } | null = null;

export const cancelPendingScreenCapture = (): void => {
  if (openPicker) {
    openPicker.isCancelled = true;
    openPicker = null;
  }
};

export const useScreenShare = (): {
  isSupported: boolean;
  isSharing: boolean;
  isLoading: boolean;
  toggle: () => Promise<void>;
} => {
  const { toggleContentShare, isLocalUserSharing, isLocalShareLoading } = useContentShareControls();
  const isStartPending = useRef(false);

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
    const isStarting = !isLocalUserSharing && !isLocalShareLoading;

    if (isStarting && openPicker) {
      return;
    }

    isStartPending.current = isStarting;

    let stream: MediaStream | undefined;
    try {
      if (isStarting) {
        const picker = { isCancelled: false };
        openPicker = picker;

        try {
          stream = await navigator.mediaDevices.getDisplayMedia(DISPLAY_MEDIA_OPTIONS);
        } finally {
          if (openPicker === picker) {
            openPicker = null;
          }
        }

        if (picker.isCancelled) {
          isStartPending.current = false;
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        await toggleContentShare(stream);
      } else {
        await toggleContentShare();
      }
    } catch (error: unknown) {
      isStartPending.current = false;
      stream?.getTracks().forEach((track) => track.stop());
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
