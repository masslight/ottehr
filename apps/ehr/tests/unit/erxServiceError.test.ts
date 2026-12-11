import { RenewalResponseInput } from 'utils/lib/types/api/erx.types';
import { CancelPrescriptionInput, OrderPrescriptionInput } from 'utils/lib/types/api/order-prescription.types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelPrescription,
  enrollPractitioner,
  orderPrescription,
  respondToChange,
  respondToRenewal,
} from '../../src/api/api';

const ID = '3f2c9a1e-7b4d-4c8e-9f0a-1b2c3d4e5f60';

/** The eRx service refusing the call, as it writes its errors. */
const refuse = (message: string): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ message, code: 4000 }) }))
  );
};

const enroll = (): Promise<unknown> => enrollPractitioner('token', 'practitioner-1', 'location-1');
const order = (): Promise<unknown> => orderPrescription('token', {} as OrderPrescriptionInput);
const cancel = (): Promise<unknown> => cancelPrescription('token', {} as CancelPrescriptionInput);
const answer = (): Promise<unknown> => respondToRenewal('token', {} as RenewalResponseInput);

// Claim audit r7, flag 3: staff can't act on eRx v4's own wording or a record id.
describe('eRx service errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('puts the messages staff meet in plain words, with no record id', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cases: [string, () => Promise<unknown>, string][] = [
      [
        `Practitioner ${ID} must have an NPI identifier`,
        enroll,
        'Your profile has no NPI. Ask an administrator to add it.',
      ],
      [
        `Practitioner ${ID} must have a first and last name`,
        enroll,
        'Your profile is missing a first or last name. Ask an administrator to add it.',
      ],
      ['forbidden', enroll, "You don't have permission to do this in e-prescribing."],
      [`Location not found: ${ID}`, enroll, "This visit's location can't be found."],
      [
        `Encounter ${ID} must have a location`,
        order,
        'This visit has no location. Add one to the visit and try again.',
      ],
      [`Location not found: ${ID}`, order, "This visit's location can't be found."],
      [`MedicationRequest not found: ${ID}`, cancel, "This prescription can't be found."],
      [`MedicationRequest ${ID} must have a status of active`, cancel, 'This prescription is no longer active.'],
      [`MedicationRequest not found: ${ID}`, answer, "This prescription can't be found."],
      [`Task ${ID} is not a renewal request`, answer, "This task isn't a refill request."],
      [
        'The renewal request has expired',
        answer,
        'This refill request has expired. The pharmacy needs to send a new one.',
      ],
      // Decision 186 (D8-7): eRx v4 writes the same for a change request.
      [
        'The change request has expired',
        () => respondToChange('token', {} as never),
        'This change request has expired. The pharmacy needs to send a new one.',
      ],
    ];
    for (const [message, call, plain] of cases) {
      refuse(message);
      await expect(call()).rejects.toThrow(plain);
    }
  });

  it('shows the call’s usual failure for any other message with a record id, which goes to the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    refuse(`Location ${ID} is not active`);
    await expect(enroll()).rejects.toThrow(
      new Error('An error occurred while enrolling in Surescripts. Please try again.')
    );
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('is not active'));
    // One with no id still shows as written.
    refuse('Surescripts is unavailable');
    await expect(enroll()).rejects.toThrow(new Error('Surescripts is unavailable'));
    refuse(`Encounter ${ID} does not belong to patient ${ID.toUpperCase()}`);
    await expect(order()).rejects.toThrow(new Error("The prescription couldn't be sent. Please try again."));
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining(`does not belong to patient`));
    refuse(`MedicationRequest ${ID} was not sent to Surescripts`);
    await expect(cancel()).rejects.toThrow(new Error("The cancellation couldn't be sent. Please try again."));
    refuse(`Task ${ID} is already completed`);
    await expect(answer()).rejects.toThrow(
      new Error("The answer to the refill request couldn't be sent. Please try again.")
    );
    refuse('Pharmacy rejected the order');
    await expect(order()).rejects.toThrow(new Error('Pharmacy rejected the order'));
  });
});
