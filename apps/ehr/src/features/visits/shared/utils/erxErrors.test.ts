import { ADDRESS_LINE_1_MAX_LENGTH } from 'utils/lib/validation/constants';
import { describe, expect, it } from 'vitest';
import {
  getErxPatientSyncErrorMessage,
  getErxPractitionerEnrollmentErrorMessage,
  isErxPatientNotSyncedError,
  isErxPermissionDeniedError,
} from './erxErrors';

describe('getErxPatientSyncErrorMessage', () => {
  it('leaves other DoseSpot address line 1 errors to the generic patient-data message', () => {
    const message =
      'Error creating patient: ; {"Message":"The request is invalid.","ModelState":{"request.Address1":["The Address1 field is required."]}}';

    expect(getErxPatientSyncErrorMessage({ code: '4006', message })).toBe('Something is wrong with patient data.');
  });

  it.each(['4006', '5000', undefined])('explains a DoseSpot address line 1 rejection under code %s', (code) => {
    const message =
      'Error creating patient: ; {"Message":"The request is invalid.","ModelState":{"request.Address1":["The field Address1 must be a string with a maximum length of 35."]}}';

    expect(getErxPatientSyncErrorMessage({ code, message })).toBe(
      `Patient's address line 1 is longer than ${ADDRESS_LINE_1_MAX_LENGTH} characters, which eRx does not accept. Please shorten it in the patient's record.`
    );
  });

  it('returns the generic message for non-4006 errors', () => {
    expect(getErxPatientSyncErrorMessage({ code: '5000', message: 'boom' })).toBe(
      'Something went wrong while trying to sync patient to eRx'
    );
    expect(getErxPatientSyncErrorMessage({})).toBe('Something went wrong while trying to sync patient to eRx');
  });

  it('maps a 4006 phone error and includes the provided phone number', () => {
    expect(getErxPatientSyncErrorMessage({ code: '4006', message: 'Invalid phone number' }, '+1 555 000 1111')).toBe(
      "Patient has specified some wrong phone number: +1 555 000 1111. Please provide a real patient's phone number"
    );
  });

  it('maps a 4006 unconfigured-service error', () => {
    expect(getErxPatientSyncErrorMessage({ code: '4006', message: 'eRx service is not configured' })).toBe(
      'eRx service is not configured. Please contact support.'
    );
  });

  it('maps a 4006 missing-weight error for minors', () => {
    expect(
      getErxPatientSyncErrorMessage({
        code: '4006',
        message: 'Weight must be entered for patient 18 years old and under',
      })
    ).toBe(
      "Weight must be entered for patient 18 years old and under. Please specify patient's weight in the 'Vitals' tab."
    );
  });

  it('falls back to a generic patient-data message for other 4006 errors', () => {
    expect(getErxPatientSyncErrorMessage({ code: '4006', message: 'something else' })).toBe(
      'Something is wrong with patient data.'
    );
  });

  // The cases above all pass the bare phrase, so they would pass with an exact-equality check too.
  // These pin the loose matching: the text comes from DoseSpot and can gain a prefix, a trailing
  // period or different capitalisation without notice, and a miss silently drops the actionable hint.
  it.each([
    [
      'a wrapped and punctuated message',
      'Validation failed: Weight must be entered for patient 18 years old and under.',
    ],
    ['different capitalisation', 'WEIGHT MUST BE ENTERED FOR PATIENT 18 YEARS OLD AND UNDER'],
  ])('still maps the missing-weight error given %s', (_label, message) => {
    expect(getErxPatientSyncErrorMessage({ code: '4006', message })).toBe(
      "Weight must be entered for patient 18 years old and under. Please specify patient's weight in the 'Vitals' tab."
    );
  });

  it('matches the unconfigured-service error regardless of capitalisation', () => {
    expect(getErxPatientSyncErrorMessage({ code: '4006', message: 'ERX Service Is Not Configured' })).toBe(
      'eRx service is not configured. Please contact support.'
    );
  });
});

// The 4-digit cases are the important negatives, and the reason the mapper above types `code` as a
// string: an eRx failure carries an internal code, not the HTTP status. They are why callers must fail
// closed rather than reading "not a denial" as "the request was fine".
describe('isErxPermissionDeniedError', () => {
  it.each([
    ['the status in code', { code: 403 }],
    ['a 401 in code', { code: 401 }],
    ['a status field', { status: 403 }],
    ["Ottehr's APIError shape", { statusCode: 403 }],
    ['a stringified status', { code: '403' }],
  ])('detects %s', (_label, error) => {
    expect(isErxPermissionDeniedError(error)).toBe(true);
  });

  it.each([
    ['an eRx internal code', { code: 4006 }],
    ['an eRx internal code as a string', { code: '4006' }],
    ['a not-found', { code: 404 }],
    ['a server error', { statusCode: 500 }],
    ['a bare Error', new Error('boom')],
    ['null', null],
    ['undefined', undefined],
    ['a string', '403'],
  ])('does not report %s as a permission denial', (_label, error) => {
    expect(isErxPermissionDeniedError(error)).toBe(false);
  });
});

describe('isErxPatientNotSyncedError', () => {
  it('detects the missing eRx patient identifier error', () => {
    expect(
      isErxPatientNotSyncedError({
        code: '4006',
        message: 'eRx patient identifier must be included on patient resource',
      })
    ).toBe(true);
  });

  it('tolerates a numeric code and different capitalisation', () => {
    expect(isErxPatientNotSyncedError({ code: 4006, message: 'eRx Patient Identifier must be included.' })).toBe(true);
  });

  it.each([
    ['other 4006 errors', { code: '4006', message: 'Invalid phone number' }],
    ['a different code', { code: '5000', message: 'eRx patient identifier must be included on patient resource' }],
    ['null', null],
    ['a string', 'eRx patient identifier must be included'],
  ])('does not match %s', (_label, error) => {
    expect(isErxPatientNotSyncedError(error)).toBe(false);
  });
});

describe('getErxPractitionerEnrollmentErrorMessage', () => {
  it('explains a DoseSpot address line 1 rejection', () => {
    const message =
      'Error creating clinician: ; {"Message":"The request is invalid.","ModelState":{"request.Address1":["The field Address1 must be a string with a maximum length of 35."]}}';

    expect(getErxPractitionerEnrollmentErrorMessage({ code: '5000', message })).toBe(
      `Your address line 1 is longer than ${ADDRESS_LINE_1_MAX_LENGTH} characters, which eRx does not accept. Please shorten it in your employee profile.`
    );
  });

  it('keeps the generic message for any other failure', () => {
    expect(getErxPractitionerEnrollmentErrorMessage({ code: '5000', message: 'boom' })).toBe(
      'Enrolling practitioner to eRx failed'
    );
  });
});
