import { safelyCaptureException } from 'utils/lib/frontend/sentry';

export type MediaInputKind = 'microphone' | 'camera';

export type MediaInputFailureReason = 'blocked' | 'blocked-by-system' | 'unavailable';

export interface MediaInputFailure {
  reason: MediaInputFailureReason;
  // The reason plus the original error names and messages, so a repeat of the same failure is recognized.
  signature: string;
}

export type MediaInputContext = 'call' | 'settings';

export interface MediaInputFailureMessage {
  text: string;
  action: 'retry' | 'reload';
}

const PERMISSION_ERROR_NAMES = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'];

// WebKit on iOS rejects with NotAllowedError and this message when the requested microphone is missing from the
// audio session's input list: a device problem, not a permission decision.
const IOS_MISSING_AUDIO_DEVICE_MESSAGE = 'AVAudioSessionCaptureDevice';

// Chrome's message when the operating system, not the browser, denies access.
const SYSTEM_DENIAL_MESSAGE = 'Permission denied by system';

const MAX_ERROR_CHAIN_LENGTH = 5;

interface ErrorDetails {
  name: string;
  message: string;
}

// The Chime SDK wraps browser errors (e.g. as PermissionDeniedError) and keeps the browser's error in `cause`.
const getErrorChain = (error: unknown): ErrorDetails[] => {
  const chain: ErrorDetails[] = [];
  let current = error;
  while (current && typeof current === 'object' && chain.length < MAX_ERROR_CHAIN_LENGTH) {
    const { name, message, cause } = current as { name?: unknown; message?: unknown; cause?: unknown };
    chain.push({
      name: typeof name === 'string' ? name : '',
      message: typeof message === 'string' ? message : '',
    });
    current = cause;
  }
  return chain;
};

const getFailureReason = (chain: ErrorDetails[]): MediaInputFailureReason => {
  const messages = chain.map(({ message }) => message);
  if (messages.some((message) => message.includes(IOS_MISSING_AUDIO_DEVICE_MESSAGE))) {
    return 'unavailable';
  }
  if (!chain.some(({ name }) => PERMISSION_ERROR_NAMES.includes(name))) {
    return 'unavailable';
  }
  return messages.some((message) => message.includes(SYSTEM_DENIAL_MESSAGE)) ? 'blocked-by-system' : 'blocked';
};

export const getMediaInputFailure = (error: unknown): MediaInputFailure => {
  const chain = getErrorChain(error);
  const reason = getFailureReason(chain);
  // Only the browser's own error: the Chime SDK's wrapper message depends on how fast the browser answered
  // ("Permission denied by browser" vs "by user"), so one denial would otherwise look like two failures.
  const browserError = chain[chain.length - 1];
  const details = browserError ? [browserError.name, browserError.message].filter(Boolean).join(': ') : String(error);
  return { reason, signature: `${reason}|${details}` };
};

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const getMediaInputFailureMessage = ({
  kind,
  reason,
  context,
  isWebKit,
}: {
  kind: MediaInputKind;
  reason: MediaInputFailureReason;
  context: MediaInputContext;
  // Safari and every iOS browser: after a denial, WebKit refuses further requests from the page until it reloads.
  isWebKit: boolean;
}): MediaInputFailureMessage => {
  const impact = context === 'call' ? `, so the provider can't ${kind === 'microphone' ? 'hear' : 'see'} you` : '';
  const device = capitalize(kind);

  switch (reason) {
    case 'blocked':
      return isWebKit
        ? {
            text: `${device} access is blocked${impact}. Reload this page and allow the ${kind} when asked. If you aren't asked, allow the ${kind} for this website in your browser or device settings, then reload.`,
            action: 'reload',
          }
        : {
            text: `${device} access is blocked${impact}. Use the icon next to the web address to allow the ${kind} for this site, then select Try again. If it still doesn't work, reload this page.`,
            action: 'retry',
          };
    case 'blocked-by-system':
      return {
        text: `Your device's privacy settings don't allow your browser to use the ${kind}${impact}. Turn on ${kind} access for your browser in your device's privacy settings, then select Try again. You may need to restart your browser and open this page again.`,
        action: 'retry',
      };
    case 'unavailable':
      return {
        text: `We couldn't turn on your ${kind}${impact}. Make sure it's connected and not being used by another app, then select Try again.`,
        action: 'retry',
      };
  }
};

// Failures already sent to Sentry for the current call, by device and signature. The call controls and the settings
// dialog (which remounts on every open) report through here, so retries and reopening don't send the failure again.
const reportedFailures = new Set<string>();

export const resetMediaInputFailureReports = (): void => {
  reportedFailures.clear();
};

// Sends the original error, so Sentry keeps the browser error the Chime SDK wrapped as a linked cause.
export const reportMediaInputFailure = (
  kind: MediaInputKind,
  failure: MediaInputFailure,
  error: unknown,
  context: MediaInputContext
): void => {
  const key = `${kind}|${failure.signature}`;
  if (reportedFailures.has(key)) {
    return;
  }
  reportedFailures.add(key);
  safelyCaptureException(error, {
    level: 'warning',
    tags: { mediaInput: kind, mediaInputFailure: failure.reason, mediaInputContext: context },
  });
};

// The saved choice if still listed, otherwise the SDK's selection, otherwise the first listed device. Browsers hide
// device IDs until access is granted; `{}` then asks the browser for its default device, so the request can prompt
// again or fail with the real reason.
export const resolveMediaInputDevice = <T>(
  preferredDeviceId: string,
  devices: { deviceId: string }[],
  selectedDevice: T | undefined,
  allowDefaultDevice: boolean
): T | string | MediaTrackConstraints | undefined => {
  const deviceIds = devices.map(({ deviceId }) => deviceId).filter(Boolean);
  if (preferredDeviceId && deviceIds.includes(preferredDeviceId)) {
    return preferredDeviceId;
  }
  if (selectedDevice) {
    return selectedDevice;
  }
  if (deviceIds.length) {
    return deviceIds[0];
  }
  return allowDefaultDevice ? {} : undefined;
};
