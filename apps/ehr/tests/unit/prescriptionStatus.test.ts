import { DateTime } from 'luxon';
import { ErxEventDTO, PrescribedMedicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { describe, expect, it } from 'vitest';
import {
  cancelDeniedWarning,
  erxEventText,
  isPrescriptionActionAvailable,
  isPrescriptionCancellable,
  prescriptionActionUnavailableText,
  prescriptionStatusView,
  prescriptionToOrderForPharmacy,
  REPLACED_BY_CHANGE,
} from '../../src/features/visits/in-person/components/erx/prescriptionStatus';

const DISPENSED_AT = '2026-10-27T16:00:00.000Z';
const ordered: ErxEventDTO = { code: 'ordered', recorded: '2026-10-27T15:00:00.000Z' };
const accepted: ErxEventDTO = { code: 'accepted', recorded: '2026-10-27T15:01:00.000Z' };
const event = (code: string, text?: string, recorded = '2026-10-27T17:00:00.000Z'): ErxEventDTO => ({
  code,
  text,
  recorded,
});
const cancelRequested = event('cancelrequested', 'Cancellation requested with reason: Sent in error');
const cancelledWith = (cancelResponse: ErxEventDTO['cancelResponse']): ErxEventDTO => ({
  ...event('cancelled', 'Cancellation confirmed by pharmacy'),
  cancelResponse,
});
const deniedWith: ErxEventDTO = {
  ...event('canceldenied', 'Cancellation denied by pharmacy: Picked up yesterday'),
  cancelResponse: {
    denialReasonCode: { code: 'XX', display: 'Reason code description' },
    denialReason: 'Picked up yesterday',
    priorDispensing: true,
  },
};
const rx = (status: PrescribedMedicationDTO['status'], ...events: ErxEventDTO[]): PrescribedMedicationDTO => ({
  resourceId: 'rx-1',
  status,
  events: [ordered, ...events],
});

type AnsweredCase = [string, PrescribedMedicationDTO, ReturnType<typeof prescriptionStatusView>];

describe('prescription status chip and latest event', () => {
  it.each([
    ['sending', rx('draft'), { chip: 'Sending', detail: 'Waiting for Surescripts' }],
    [
      'error',
      rx('stopped', event('error 601', 'Surescripts reported an error: Receiver unable to process')),
      { chip: 'Error', detail: 'Surescripts reported an error: Receiver unable to process' },
    ],
    [
      'cancel requested',
      rx('active', accepted, cancelRequested),
      { chip: 'Cancel requested', detail: 'Sent in error · waiting for the pharmacy' },
    ],
    [
      'cancelled',
      rx('cancelled', accepted, cancelRequested, event('cancelled', 'Cancellation confirmed by pharmacy')),
      { chip: 'Cancelled', detail: 'Confirmed by the pharmacy' },
    ],
    [
      'cancel denied',
      rx(
        'active',
        accepted,
        cancelRequested,
        event('canceldenied', 'Cancellation denied by pharmacy: Already picked up')
      ),
      { chip: 'Sent', detail: 'Cancel denied: Already picked up' },
    ],
    ['sent', rx('active', accepted), { chip: 'Sent', detail: undefined }],
    [
      'dispensed',
      rx('active', accepted, event('dispensed', undefined, DISPENSED_AT)),
      { chip: 'Sent', detail: `Dispensed ${DateTime.fromISO(DISPENSED_AT).toFormat('MM/dd')}` },
    ],
    [
      'partially dispensed',
      rx('active', accepted, event('partiallydispensed', undefined, DISPENSED_AT)),
      { chip: 'Sent', detail: `Partially dispensed ${DateTime.fromISO(DISPENSED_AT).toFormat('MM/dd')}` },
    ],
    ['not dispensed', rx('active', accepted, event('notdispensed')), { chip: 'Sent', detail: 'Not dispensed' }],
    ['transferred', rx('active', accepted, event('transferred')), { chip: 'Sent', detail: 'Transferred' }],
    [
      'renewal requested, after a dispense',
      rx('active', accepted, event('dispensed', undefined, DISPENSED_AT), event('renewalrequested')),
      { chip: 'Sent', detail: 'Refill requested by the pharmacy' },
    ],
    [
      'change requested',
      rx('active', accepted, event('changerequested')),
      { chip: 'Sent', detail: 'Change requested by the pharmacy' },
    ],
    // An open request wins over a later fill event, as both open kinds do (decision 39, audit r5 line 432).
    [
      'renewal requested and still open, then dispensed',
      rx('active', accepted, event('renewalrequested'), event('dispensed', undefined, DISPENSED_AT)),
      { chip: 'Sent', detail: 'Refill requested by the pharmacy' },
    ],
    [
      'change requested and still open, then not dispensed',
      rx('active', accepted, event('changerequested'), event('notdispensed')),
      { chip: 'Sent', detail: 'Change requested by the pharmacy' },
    ],
    // A request shows only until it's answered or withdrawn; then the pharmacy's fill event before it, if any.
    [
      'renewal requested, then approved',
      rx(
        'active',
        accepted,
        event('dispensed', undefined, DISPENSED_AT),
        event('renewalrequested'),
        event('renewalapproved', 'Renewal approved for 2 refills')
      ),
      { chip: 'Sent', detail: `Dispensed ${DateTime.fromISO(DISPENSED_AT).toFormat('MM/dd')}` },
    ],
    ...['renewaldenied', 'renewalretracted'].map(
      (answer): AnsweredCase => [
        `renewal requested, then ${answer}`,
        rx('active', accepted, event('renewalrequested'), event(answer)),
        { chip: 'Sent', detail: undefined },
      ]
    ),
    ...['changedenied', 'changeretracted'].map(
      (answer): AnsweredCase => [
        `change requested, then ${answer}`,
        rx('active', accepted, event('changerequested'), event(answer)),
        { chip: 'Sent', detail: undefined },
      ]
    ),
    // The original an approved change replaced, so it doesn't read as a second live prescription (domain r4 #3).
    [
      'change requested, then changeapproved',
      rx('active', accepted, event('changerequested'), event('changeapproved', undefined, DISPENSED_AT)),
      {
        chip: 'Sent',
        detail: `Replaced by an approved change ${DateTime.fromISO(DISPENSED_AT).toLocal().toFormat('MM/dd')}`,
      },
    ],
    [
      'replaced, with another change request still open',
      rx(
        'active',
        accepted,
        event('changerequested'),
        event('changeapproved', undefined, DISPENSED_AT),
        event('changerequested')
      ),
      {
        chip: 'Sent',
        detail: `Replaced by an approved change ${DateTime.fromISO(DISPENSED_AT).toLocal().toFormat('MM/dd')}`,
      },
    ],
    // Pending isn't a final answer: the request's task stays open (staging 5c57dae2).
    ...['renewal', 'change'].map(
      (kind): AnsweredCase => [
        `${kind} requested, then pended`,
        rx('active', accepted, event(`${kind}requested`), event(`${kind}pending`)),
        { chip: 'Sent', detail: `${kind === 'renewal' ? 'Refill' : 'Change'} requested by the pharmacy` },
      ]
    ),
    // One answer closes one request; the others stay open (staging 28828ee5).
    [
      'two renewals requested, one approved',
      rx('active', accepted, event('renewalrequested'), event('renewalrequested'), event('renewalapproved')),
      { chip: 'Sent', detail: 'Refill requested by the pharmacy' },
    ],
    [
      'two renewals requested, both answered',
      rx(
        'active',
        accepted,
        event('renewalrequested'),
        event('renewalrequested'),
        event('renewalapproved'),
        event('renewaldenied')
      ),
      { chip: 'Sent', detail: undefined },
    ],
    [
      'renewal requested again after an answered one',
      rx('active', accepted, event('renewalrequested'), event('renewalapproved'), event('renewalrequested')),
      { chip: 'Sent', detail: 'Refill requested by the pharmacy' },
    ],
    [
      'change requested after an answered renewal request',
      rx('active', accepted, event('renewalrequested'), event('changerequested'), event('renewaldenied')),
      { chip: 'Sent', detail: 'Change requested by the pharmacy' },
    ],
    // Each open kind shows (domain r4 #2, staging 5c57dae2).
    [
      'renewal and change both requested',
      rx('active', accepted, event('renewalrequested'), event('renewalpending'), event('changerequested')),
      { chip: 'Sent', detail: 'Refill and change requested by the pharmacy' },
    ],
    [
      'cancelled, with the pharmacy’s note',
      rx('cancelled', accepted, cancelRequested, cancelledWith({ note: 'Patient told', priorDispensing: true })),
      { chip: 'Cancelled', detail: 'Confirmed by the pharmacy · pharmacy note: Patient told · Already dispensed' },
    ],
    [
      'cancel denied, with the reason code’s description, the reason and prior dispensing',
      rx('active', accepted, cancelRequested, deniedWith),
      {
        chip: 'Sent',
        detail: 'Cancel denied: Reason code description; Picked up yesterday; Already dispensed',
      },
    ],
    // Never the FHIR code as the chip: "Other", with the code on hover.
    ['a status the eRx service does not set', rx('completed'), { chip: 'Other', detail: 'Status code: completed' }],
    [
      'cancel denied with a reason code the pharmacy sent no description for',
      rx('active', accepted, cancelRequested, {
        ...event('canceldenied', 'Cancellation denied by pharmacy:'),
        cancelResponse: { denialReasonCode: { code: 'AA' } },
      }),
      { chip: 'Sent', detail: 'Cancel denied' },
    ],
  ])('%s', (_name, prescription, expected) => {
    expect(prescriptionStatusView(prescription)).toEqual(expected);
  });
});

// Review D2-8: the pharmacy's reason is what tells staff whether a second copy is needed.
describe('the warning that a denied-cancel prescription stays live', () => {
  it('gives the pharmacy’s reason when there is one', () => {
    expect(
      cancelDeniedWarning({
        ...rx('active', accepted, cancelRequested, {
          ...event('canceldenied'),
          cancelResponse: { priorDispensing: true },
        }),
        name: 'Amoxicillin 400 mg/5ml Susp',
        pharmacyName: 'Apex Discount Drugs',
      })
    ).toBe('Amoxicillin 400 mg/5ml Susp stays live at Apex Discount Drugs: its cancel was denied (Already dispensed).');
    expect(
      cancelDeniedWarning({
        ...rx('active', accepted, cancelRequested, event('canceldenied', 'Cancellation denied by pharmacy:')),
        name: 'Cefuroxime 250 mg/5ml Susp',
      })
    ).toBe('Cefuroxime 250 mg/5ml Susp stays live at its pharmacy: its cancel was denied.');
  });
});

describe('the history’s words for an event', () => {
  it('keeps the service’s text', () => {
    expect(erxEventText(cancelRequested)).toBe('Cancellation requested with reason: Sent in error');
  });

  // Staging's renewed and changed events name the original by its record id, which staff can't use.
  it('leaves out the record id the original prescription is named by', () => {
    expect(erxEventText(event('renewed', 'Prescription renewed from 950a8c78-b555-4980-90e1-2edfd5e9ee2f'))).toBe(
      'Prescription renewed'
    );
    expect(erxEventText(event('changed', 'Prescription changed from 950a8c78-b555-4980-90e1-2edfd5e9ee2f'))).toBe(
      'Prescription changed'
    );
    expect(erxEventText(event('renewed', 'Prescription renewed from Main St Pharmacy'))).toBe(
      'Prescription renewed from Main St Pharmacy'
    );
  });

  it('gives the pharmacy’s whole cancel reply', () => {
    expect(erxEventText(deniedWith)).toBe(
      'Cancellation denied by pharmacy: Reason code description; Picked up yesterday; Already dispensed'
    );
    expect(erxEventText(cancelledWith({ note: 'Patient told' }))).toBe(
      'Cancellation confirmed by pharmacy · pharmacy note: Patient told'
    );
    expect(erxEventText(event('canceldenied', 'Cancellation denied by pharmacy: Already picked up'))).toBe(
      'Cancellation denied by pharmacy: Already picked up'
    );
  });
});

describe('a denied-cancel prescription’s actions', () => {
  it('name it Cancel denied, since it can’t be cancelled again', () => {
    expect(
      prescriptionActionUnavailableText('cancel', [rx('active', accepted, cancelRequested, event('canceldenied'))])
    ).toBe("Cancel prescription isn't available for prescriptions with status Cancel denied.");
  });
});

// Domain r3 #1: the pharmacy discontinued the original when the change was approved, and the replacement is live.
describe('a prescription an approved change request replaced', () => {
  const replaced = rx('active', accepted, event('changerequested'), event('changeapproved'));

  it.each(['cancel', 'sendToAnotherPharmacy'] as const)('offers no %s, and says why', (action) => {
    expect(isPrescriptionActionAvailable(action, replaced)).toBe(false);
    expect(prescriptionActionUnavailableText(action, [replaced])).toContain(REPLACED_BY_CHANGE);
  });
});

describe('an action on a status the eRx service does not set', () => {
  it('names it "Other", never the FHIR code', () => {
    expect(prescriptionActionUnavailableText('cancel', [rx('entered-in-error')])).toBe(
      "Cancel prescription isn't available for prescriptions with status Other."
    );
  });
});

describe('a prescription can be cancelled', () => {
  it('when it is active and no cancellation was ever requested', () => {
    expect(isPrescriptionCancellable(rx('active', accepted, event('dispensed')))).toBe(true);
    expect(isPrescriptionCancellable(rx('active', accepted, cancelRequested))).toBe(false);
    // The eRx service refuses a second request, even after the pharmacy denied the first.
    expect(isPrescriptionCancellable(rx('active', accepted, cancelRequested, event('canceldenied')))).toBe(false);
    expect(isPrescriptionCancellable(rx('draft'))).toBe(false);
    expect(isPrescriptionCancellable(rx('stopped'))).toBe(false);
    expect(isPrescriptionCancellable(rx('cancelled'))).toBe(false);
  });
});

describe('a compound is cancelled as a product is', () => {
  const compound = (status: PrescribedMedicationDTO['status']): PrescribedMedicationDTO => ({
    ...rx(status, accepted),
    name: 'Pain cream',
    order: { compound: { description: 'Pain cream', ingredients: [] } },
  });

  it('allows Cancel on a sent compound, alone or in a selection with a product', () => {
    expect(isPrescriptionActionAvailable('cancel', compound('active'))).toBe(true);
    expect(prescriptionActionUnavailableText('cancel', [rx('active', accepted), compound('active')])).toBeUndefined();
  });

  it('names the status first for a compound no action applies to', () => {
    expect(prescriptionActionUnavailableText('cancel', [compound('cancelled')])).toBe(
      "Cancel prescription isn't available for prescriptions with status Cancelled."
    );
  });
});

describe('sending a prescription to another pharmacy', () => {
  const stored: PrescribedMedicationDTO = {
    ...rx('stopped'),
    encounterId: 'enc-1',
    instructions: 'Take 1 capsule by mouth twice daily',
    order: {
      patientId: 'patient-1',
      ndc: '00093310901',
      medicationDescription: 'Amoxicillin 500 mg capsule',
      quantityValue: 20,
      quantityUnit: 'Capsule',
      numberOfRefills: 0,
      substitutionAllowed: true,
    },
  };
  const pharmacy = { ncpdpId: '1234567', npi: '1234567890', name: 'Main St Pharmacy', phone: '5555550100' };
  const context = { practitionerId: 'pr-1', pharmacy: pharmacy as never };

  it("sends the vitals' height and weight with the new order, and no written date", () => {
    const vitals = {
      height: { value: 131.5, unit: 'cm', measuredDate: '2026-10-08' },
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    } as const;
    const order = prescriptionToOrderForPharmacy(stored, { ...context, vitals });
    expect(order).toMatchObject({ vitals });
    expect(order).not.toHaveProperty('writtenDate');
  });

  it('carries the original’s directions blanks, so a later Reorder or refill of the new one fills them again', () => {
    const metadata = { version: 1, dose: '1', frequency: 'twice daily' } as never;
    expect(prescriptionToOrderForPharmacy({ ...stored, order: { ...stored.order, metadata } }, context)).toMatchObject({
      metadata,
    });
    expect(prescriptionToOrderForPharmacy(stored, context)).not.toHaveProperty('metadata');
  });

  // An approved refill request stores fills, not refills: one approved for 2 fills goes out with 1 refill.
  it('sends an approved refill request with its fills less the first fill as refills', () => {
    const renewed = { ...stored, order: { ...stored.order, numberOfRefills: 2 }, events: [event('renewed')] };
    expect(prescriptionToOrderForPharmacy(renewed, context)).toMatchObject({ numberOfRefills: 1 });
    expect(prescriptionToOrderForPharmacy(stored, context)).toMatchObject({ numberOfRefills: 0 });
  });

  it('leaves the vitals out when the visit has none', () => {
    expect(prescriptionToOrderForPharmacy(stored, context)).not.toHaveProperty('vitals');
  });

  it('sends the patient’s allergies with the new order, and none when there are none', () => {
    const allergies = [{ name: 'Penicillins', adverseEvent: 'Allergy to substance', source: 'Clinician' }] as const;
    expect(prescriptionToOrderForPharmacy(stored, { ...context, allergies: [...allergies] })).toMatchObject({
      allergies,
    });
    expect(prescriptionToOrderForPharmacy(stored, context)).not.toHaveProperty('allergies');
  });
});
