import Oystehr from '@oystehr/sdk';
import { RelatedPerson } from 'fhir/r4b';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isUndeliverableSmsRecipientError, sendSms, sendSmsToRelatedPersons } from '../../src/shared/communication';
import { sendErrors, sendWarning } from '../../src/shared/errors';

vi.mock('../../src/shared/errors', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendErrors: vi.fn(),
  sendWarning: vi.fn(),
}));

// The SDK types `code` as a number, but the messaging API delivers it as a string.
const invalidPhoneErrors = [4006, '4006'].map(
  (code) => new Oystehr.OystehrSdkError({ message: 'Invalid request phone number', code: code as number })
);

// A valid-format number the carrier can't deliver SMS to (a landline, a non-SMS line). Oystehr's message is
// the reliable signal — it does not fix this to the 4006 invalid-request code — so cover more than one code.
const notRouteableErrors = [400, 4006].map(
  (code) => new Oystehr.OystehrSdkError({ message: 'To number is not routeable.', code })
);

const oystehrSending = (send: (args: { resource: string }) => Promise<unknown>): Oystehr =>
  ({ transactionalSMS: { send: vi.fn(send) } }) as unknown as Oystehr;

const relatedPersons = (...ids: string[]): RelatedPerson[] =>
  ids.map((id) => ({ resourceType: 'RelatedPerson', id, patient: { reference: 'Patient/p-1' } }));

describe('SMS send errors reported to Sentry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(invalidPhoneErrors)('reports an invalid recipient phone number as a warning (code $code)', async (error) => {
    const result = await sendSmsToRelatedPersons({
      relatedPersons: relatedPersons('rp-1'),
      message: 'hi',
      oystehr: oystehrSending(() => Promise.reject(error)),
      env: 'staging',
      failStrategy: 'never-throw',
    });

    expect(result).toEqual({ total: 1, sent: 0, failures: [{ recipient: 'RelatedPerson/rp-1', error }] });
    expect(sendErrors).not.toHaveBeenCalled();
    expect(sendWarning).toHaveBeenCalledWith('SMS recipient has an invalid phone number', 'staging', {
      recipient: 'RelatedPerson/rp-1',
      code: error.code,
      message: 'Invalid request phone number',
    });
  });

  it.each(notRouteableErrors)('reports an unroutable recipient number as a warning (code $code)', async (error) => {
    const result = await sendSmsToRelatedPersons({
      relatedPersons: relatedPersons('rp-1'),
      message: 'hi',
      oystehr: oystehrSending(() => Promise.reject(error)),
      env: 'staging',
      failStrategy: 'never-throw',
    });

    expect(result).toEqual({ total: 1, sent: 0, failures: [{ recipient: 'RelatedPerson/rp-1', error }] });
    expect(sendErrors).not.toHaveBeenCalled();
    expect(sendWarning).toHaveBeenCalledWith('SMS recipient phone number is not routeable', 'staging', {
      recipient: 'RelatedPerson/rp-1',
      code: error.code,
      message: 'To number is not routeable.',
    });
  });

  it.each([
    new Oystehr.OystehrSdkError({ message: 'Internal error', code: 5000 }),
    new Oystehr.OystehrSdkError({ message: 'Invalid request message', code: 4006 }),
  ])('still reports other send failures as errors ($message)', async (outage) => {
    await sendSmsToRelatedPersons({
      relatedPersons: relatedPersons('rp-1', 'rp-2'),
      message: 'hi',
      oystehr: oystehrSending(({ resource }) =>
        Promise.reject(resource === 'RelatedPerson/rp-1' ? invalidPhoneErrors[0] : outage)
      ),
      env: 'staging',
      failStrategy: 'never-throw',
    });

    expect(sendErrors).toHaveBeenCalledTimes(1);
    expect(sendErrors).toHaveBeenCalledWith(outage, 'staging');
    expect(sendWarning).toHaveBeenCalledTimes(1);
  });

  it('reports an invalid phone number from a single send as a warning', async () => {
    await sendSms(
      'hi',
      'RelatedPerson/rp-1',
      oystehrSending(() => Promise.reject(invalidPhoneErrors[1])),
      'staging'
    );

    expect(sendErrors).not.toHaveBeenCalled();
  });

  it('reports an unroutable number from a single send as a warning', async () => {
    await sendSms(
      'hi',
      'RelatedPerson/rp-1',
      oystehrSending(() => Promise.reject(notRouteableErrors[0])),
      'staging'
    );

    expect(sendErrors).not.toHaveBeenCalled();
    expect(sendWarning).toHaveBeenCalledWith(
      'SMS recipient phone number is not routeable',
      'staging',
      expect.objectContaining({ recipient: 'RelatedPerson/rp-1', message: 'To number is not routeable.' })
    );
  });
});

describe('isUndeliverableSmsRecipientError', () => {
  it.each([
    new Oystehr.OystehrSdkError({ message: 'Invalid request phone number', code: 4006 }),
    new Oystehr.OystehrSdkError({ message: 'To number is not routeable.', code: 400 }),
    new Oystehr.OystehrSdkError({ message: 'To number is not routeable.', code: 4006 }),
  ])('is true for a bad-contact-data send failure ($message, code $code)', (error) => {
    expect(isUndeliverableSmsRecipientError(error)).toBe(true);
  });

  it.each([
    new Oystehr.OystehrSdkError({ message: 'Internal error', code: 5000 }),
    new Oystehr.OystehrSdkError({ message: 'Invalid request message', code: 4006 }),
    // The message alone is not enough — only an OystehrSdkError is downgraded, never an arbitrary throw.
    new Error('To number is not routeable.'),
  ])('is false for anything else ($message)', (error) => {
    expect(isUndeliverableSmsRecipientError(error)).toBe(false);
  });
});
