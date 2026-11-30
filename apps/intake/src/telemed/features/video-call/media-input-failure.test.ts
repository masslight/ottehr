import {
  GetUserMediaError,
  NotFoundError,
  NotReadableError,
  OverconstrainedError,
  PermissionDeniedError,
} from 'amazon-chime-sdk-js';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  getMediaInputFailure,
  getMediaInputFailureMessage,
  MediaInputFailureReason,
  reportMediaInputFailure,
  resetMediaInputFailureReports,
  resolveMediaInputDevice,
} from './media-input-failure';

vi.mock('utils/lib/frontend/sentry', () => ({ safelyCaptureException: vi.fn() }));

const IOS_MISSING_DEVICE = new DOMException('No AVAudioSessionCaptureDevice device', 'NotAllowedError');

describe('getMediaInputFailure', () => {
  test.each<[string, unknown, MediaInputFailureReason]>([
    ['a browser permission denial', new DOMException('Permission denied', 'NotAllowedError'), 'blocked'],
    [
      'the Chime SDK wrapping a browser denial',
      new PermissionDeniedError(
        new DOMException('Permission denied', 'NotAllowedError'),
        'Permission denied by browser'
      ),
      'blocked',
    ],
    ['an insecure-context SecurityError', new DOMException('Insecure context', 'SecurityError'), 'blocked'],
    [
      'Chrome reporting an operating-system denial',
      new PermissionDeniedError(
        new DOMException('Permission denied by system', 'NotAllowedError'),
        'Permission denied by browser'
      ),
      'blocked-by-system',
    ],
    ['the iOS missing-microphone error', IOS_MISSING_DEVICE, 'unavailable'],
    [
      'the iOS missing-microphone error wrapped by the Chime SDK',
      new PermissionDeniedError(IOS_MISSING_DEVICE, 'Permission denied by browser'),
      'unavailable',
    ],
    ['no device', new NotFoundError(new DOMException('Requested device not found', 'NotFoundError')), 'unavailable'],
    [
      'a busy device',
      new NotReadableError(new DOMException('Could not start video source', 'NotReadableError')),
      'unavailable',
    ],
    ['an unsatisfiable constraint', new OverconstrainedError(new Error('deviceId')), 'unavailable'],
    ['an aborted request', new GetUserMediaError(new DOMException('Aborted', 'AbortError')), 'unavailable'],
    ['a TypeError', new TypeError('At least one of audio and video must be requested'), 'unavailable'],
    ['a non-error value', 'something went wrong', 'unavailable'],
    ['no value', undefined, 'unavailable'],
  ])('classifies %s', (_description, error, reason) => {
    expect(getMediaInputFailure(error).reason).toBe(reason);
  });

  test("identifies a failure by the browser's error, so different causes stay distinct", () => {
    const chromeDenial = getMediaInputFailure(
      new PermissionDeniedError(
        new DOMException('Permission denied', 'NotAllowedError'),
        'Permission denied by browser'
      )
    );
    const safariDenial = getMediaInputFailure(
      new PermissionDeniedError(
        new DOMException('The request is not allowed by the user agent', 'NotAllowedError'),
        'Permission denied by browser'
      )
    );

    expect(chromeDenial.signature).toBe('blocked|NotAllowedError: Permission denied');
    expect(safariDenial.signature).not.toBe(chromeDenial.signature);
  });

  test("treats one denial the same whether the Chime SDK called it 'by user' or 'by browser'", () => {
    // The SDK words the same browser error differently depending on how fast the browser answered.
    const slowAnswer = new PermissionDeniedError(
      new DOMException('Permission denied', 'NotAllowedError'),
      'Permission denied by user'
    );
    const fastAnswer = new PermissionDeniedError(
      new DOMException('Permission denied', 'NotAllowedError'),
      'Permission denied by browser'
    );

    expect(getMediaInputFailure(slowAnswer)).toEqual(getMediaInputFailure(fastAnswer));
    expect(getMediaInputFailure(fastAnswer)).toEqual(
      getMediaInputFailure(new DOMException('Permission denied', 'NotAllowedError'))
    );
  });
});

describe('getMediaInputFailureMessage', () => {
  test('tells WebKit users to reload, because WebKit keeps refusing a page that was denied', () => {
    const message = getMediaInputFailureMessage({
      kind: 'microphone',
      reason: 'blocked',
      context: 'call',
      isWebKit: true,
    });

    expect(message.action).toBe('reload');
    expect(message.text).toBe(
      "Microphone access is blocked, so the provider can't hear you. Reload this page and allow the microphone when asked. If you aren't asked, allow the microphone for this website in your browser or device settings, then reload."
    );
  });

  test('tells other browsers to allow access from the address bar, then retry', () => {
    const message = getMediaInputFailureMessage({
      kind: 'camera',
      reason: 'blocked',
      context: 'call',
      isWebKit: false,
    });

    expect(message.action).toBe('retry');
    expect(message.text).toBe(
      "Camera access is blocked, so the provider can't see you. Use the icon next to the web address to allow the camera for this site, then select Try again. If it still doesn't work, reload this page."
    );
  });

  test('points an operating-system denial to the device privacy settings', () => {
    const message = getMediaInputFailureMessage({
      kind: 'microphone',
      reason: 'blocked-by-system',
      context: 'call',
      isWebKit: false,
    });

    expect(message.action).toBe('retry');
    expect(message.text).toContain("Your device's privacy settings don't allow your browser to use the microphone");
    expect(message.text).toContain('You may need to restart your browser and open this page again.');
  });

  test.each([true, false])('offers a retry for an unavailable device (WebKit: %s)', (isWebKit) => {
    const message = getMediaInputFailureMessage({ kind: 'camera', reason: 'unavailable', context: 'call', isWebKit });

    expect(message).toEqual({
      text: "We couldn't turn on your camera, so the provider can't see you. Make sure it's connected and not being used by another app, then select Try again.",
      action: 'retry',
    });
  });

  test('leaves out the call impact in the settings dialog', () => {
    const message = getMediaInputFailureMessage({
      kind: 'microphone',
      reason: 'unavailable',
      context: 'settings',
      isWebKit: false,
    });

    expect(message.text).toBe(
      "We couldn't turn on your microphone. Make sure it's connected and not being used by another app, then select Try again."
    );
  });
});

describe('resolveMediaInputDevice', () => {
  const devices = [{ deviceId: 'built-in' }, { deviceId: 'usb' }];

  test('uses the saved device when it is still listed', () => {
    expect(resolveMediaInputDevice('usb', devices, 'built-in', false)).toBe('usb');
  });

  test("falls back to the SDK's selection when the saved device is gone", () => {
    expect(resolveMediaInputDevice('unplugged', devices, 'built-in', false)).toBe('built-in');
  });

  test('uses the first listed device when nothing is selected', () => {
    expect(resolveMediaInputDevice('', devices, '', false)).toBe('built-in');
  });

  test("asks for the browser's default device when device IDs are hidden", () => {
    const hiddenDevices = [{ deviceId: '' }];

    expect(resolveMediaInputDevice('', hiddenDevices, '', true)).toEqual({});
    expect(resolveMediaInputDevice('', hiddenDevices, '', false)).toBeUndefined();
  });
});

describe('reportMediaInputFailure', () => {
  beforeEach(() => {
    vi.mocked(safelyCaptureException).mockClear();
    resetMediaInputFailureReports();
  });

  test('sends the original error with the device, reason and context', () => {
    const error = new PermissionDeniedError(IOS_MISSING_DEVICE, 'Permission denied by browser');

    reportMediaInputFailure('microphone', getMediaInputFailure(error), error, 'call');

    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
    expect(safelyCaptureException).toHaveBeenCalledWith(error, {
      level: 'warning',
      tags: { mediaInput: 'microphone', mediaInputFailure: 'unavailable', mediaInputContext: 'call' },
    });
  });

  test('sends each failure once per call, whichever surface hits it again', () => {
    const callError = new PermissionDeniedError(new DOMException('Permission denied', 'NotAllowedError'));
    const settingsError = new DOMException('Permission denied', 'NotAllowedError');

    reportMediaInputFailure('microphone', getMediaInputFailure(callError), callError, 'call');
    reportMediaInputFailure('microphone', getMediaInputFailure(callError), callError, 'call');
    reportMediaInputFailure('microphone', getMediaInputFailure(settingsError), settingsError, 'settings');

    expect(safelyCaptureException).toHaveBeenCalledTimes(1);
    expect(safelyCaptureException).toHaveBeenCalledWith(callError, expect.anything());
  });

  test('sends the same failure separately for each device, and again in the next call', () => {
    const error = new DOMException('Permission denied', 'NotAllowedError');
    const failure = getMediaInputFailure(error);

    reportMediaInputFailure('microphone', failure, error, 'call');
    reportMediaInputFailure('camera', failure, error, 'call');
    resetMediaInputFailureReports();
    reportMediaInputFailure('microphone', failure, error, 'call');

    expect(safelyCaptureException).toHaveBeenCalledTimes(3);
  });
});
