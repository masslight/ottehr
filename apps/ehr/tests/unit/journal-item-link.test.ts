import { Encounter, Task as FhirTask } from 'fhir/r4b';
import { TASK_INPUT_SYSTEM } from 'utils/lib/fhir/constants';
import { FOLLOWUP_SYSTEMS } from 'utils/lib/fhir/encounter';
import { DME_TASK } from 'utils/lib/types/api/dme.types';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { REFERRAL_TASK } from 'utils/lib/types/api/referrals/referrals.types';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import { LabType } from 'utils/lib/types/data/labs/labs.types';
import {
  ERX_TASK,
  FAX_TASK,
  MANUAL_TASK,
  PATIENT_REQUEST_TASK,
  RADIOLOGY_TASK,
} from 'utils/lib/types/data/tasks/types';
import { describe, expect, it } from 'vitest';
import { journalItemLink, summarizeItems, taskMenuAction } from '../../src/features/journal/helpers/journalHelpers';
import { fhirTaskToTask } from '../../src/features/visits/in-person/hooks/useTasks';

const item = (overrides: Partial<JournalItem>): JournalItem => ({
  id: 'task-1',
  taskId: 'task-1',
  kind: 'task',
  label: 'x',
  when: 'created',
  since: '2026-11-07T13:00:00.000Z',
  appointmentId: 'appt-1',
  encounterId: 'enc-1',
  patientId: 'pat-1',
  ...overrides,
});

describe('journalItemLink opens the same page as the Tasks page', () => {
  it('opens a reflex result on its report page, and an unmatched unsolicited result on Match', () => {
    const lab = { kind: 'external-lab' as const, diagnosticReportId: 'dr-1' };
    expect(journalItemLink(item({ ...lab, isReflex: true }))).toBe(
      '/in-person/appt-1/external-lab-orders/report/dr-1/order-details'
    );
    expect(journalItemLink(item({ ...lab, code: LAB_ORDER_TASK.code.matchUnsolicitedResult }))).toBe(
      '/unsolicited-results/dr-1/match'
    );
    expect(journalItemLink(item({ ...lab, appointmentId: undefined }))).toBe('/unsolicited-results/dr-1/review');
    expect(journalItemLink(item({ ...lab, orderId: 'sr-1' }))).toBe(
      '/in-person/appt-1/external-lab-orders/sr-1/order-details'
    );
  });

  it("opens a completed form's review task in the patient's Paperwork folder", () => {
    const form = item({ category: MANUAL_TASK.category.patientFollowUp, documentReferenceId: 'doc-1' });
    expect(journalItemLink(form)).toBe('/patient/pat-1/docs?folder=Paperwork');
    expect(journalItemLink(item({ category: MANUAL_TASK.category.patientFollowUp }))).toBe(
      '/in-person/appt-1/review-and-sign'
    );
  });

  it('opens an order- or section-linked task on that order or section', () => {
    expect(journalItemLink(item({ category: MANUAL_TASK.category.immunization, orderId: 'order-1' }))).toBe(
      '/in-person/appt-1/immunization/vaccine-details?scrollTo=order-1'
    );
    expect(journalItemLink(item({ category: MANUAL_TASK.category.nursingOrders, progressNoteSection: 'vitals' }))).toBe(
      '/in-person/appt-1/vitals?encounterId=enc-1'
    );
    expect(journalItemLink(item({ category: MANUAL_TASK.category.other }))).toBe('/in-person/appt-1/review-and-sign');
  });

  it("opens a DME dispense task on its order, like the Tasks page's Go to Order", () => {
    expect(journalItemLink(item({ category: DME_TASK.category, orderId: 'dr-1' }))).toBe(
      '/in-person/appt-1/dme/dr-1/order-details'
    );
  });

  it("opens a fax with no patient on Match Inbound Fax, like the Tasks page's Match button", () => {
    const fax = item({ kind: 'fax', appointmentId: undefined, patientId: undefined, communicationId: 'comm-1' });
    expect(journalItemLink({ ...fax, code: FAX_TASK.code.matchInboundFax })).toBe('/inbound-fax/comm-1/match');
    expect(journalItemLink({ ...fax, code: FAX_TASK.code.reviewInboundFax })).toBe('/tasks');
  });

  it('counts a text as unread only while the patient has unread texts, like Support Chat requests', () => {
    const text = (id: string, unread?: boolean): JournalItem => item({ id, kind: 'text-message', unread });
    expect(summarizeItems([text('a', true), text('b')])).toBe('2 actions to take: 1 unread text, 1 text');
  });

  it('opens a referral task where the Tasks page\'s "Go to task" does, not its Task notes', () => {
    // A referral task as save-referral creates it, and the Tasks page's row for it (useTasks fhirTaskToTask).
    const task = (encounterId?: string): FhirTask => ({
      resourceType: 'Task',
      id: 'task-1',
      status: 'ready',
      intent: 'order',
      groupIdentifier: { value: REFERRAL_TASK.category },
      encounter: encounterId ? { reference: `Encounter/${encounterId}` } : undefined,
      input: [
        {
          type: { coding: [{ system: TASK_INPUT_SYSTEM, code: REFERRAL_TASK.input.referralId }] },
          valueReference: { reference: 'ServiceRequest/ref-1' },
        },
        {
          type: { coding: [{ system: TASK_INPUT_SYSTEM, code: REFERRAL_TASK.input.patient }] },
          valueReference: { reference: 'Patient/pat-1' },
        },
      ],
    });
    const encounter = (partOf?: string): Encounter => ({
      resourceType: 'Encounter',
      id: 'enc-1',
      status: 'finished',
      class: { code: 'AMB' },
      appointment: [{ reference: 'Appointment/appt-1' }],
      // A scheduled follow-up: part of the first visit, with the follow-up type the Tasks page checks.
      partOf: partOf ? { reference: `Encounter/${partOf}` } : undefined,
      type: partOf
        ? [{ coding: [{ system: FOLLOWUP_SYSTEMS.type.url, code: FOLLOWUP_SYSTEMS.type.code }] }]
        : undefined,
    });
    const goToTask = (fhirTask: FhirTask, enc?: Encounter): string | undefined =>
      fhirTaskToTask(fhirTask, enc && new Map([[enc.id!, enc]])).action?.link;
    // The journal item get-provider-journal builds for it (taskToJournalItem).
    const referral = item({ category: REFERRAL_TASK.category, orderId: 'ref-1' });

    expect(journalItemLink(referral)).toBe(goToTask(task('enc-1'), encounter()));
    expect(journalItemLink(referral)).toBe('/in-person/appt-1/plan?referralId=ref-1');
    // A scheduled follow-up's chart needs ?encounterId=, as on the Tasks page.
    expect(journalItemLink({ ...referral, isFollowUpVisit: true })).toBe(
      goToTask(task('enc-1'), encounter('enc-parent'))
    );
    // With no visit: the patient record's Referrals tab.
    expect(journalItemLink({ ...referral, appointmentId: undefined, encounterId: undefined })).toBe(goToTask(task()));
    expect(taskMenuAction(referral)).toEqual({ label: 'Go to task', href: '/in-person/appt-1/plan?referralId=ref-1' });
  });

  // Lab and radiology result tasks as the subscriptions create them, for the Tasks page's row (useTasks fhirTaskToTask).
  const resultTask = (args: {
    category: string;
    system: string;
    code: string;
    basedOn: string[];
    inputs: Record<string, string>;
  }): FhirTask => ({
    resourceType: 'Task',
    id: 'task-1',
    status: 'ready',
    intent: 'order',
    groupIdentifier: { value: args.category },
    code: { coding: [{ system: args.system, code: args.code }] },
    basedOn: args.basedOn.map((reference) => ({ reference })),
    input: Object.entries(args.inputs).map(([code, valueString]) => ({
      type: { coding: [{ system: TASK_INPUT_SYSTEM, code }] },
      valueString,
    })),
  });

  it('opens a radiology result on its order, as the Tasks page’s "Go to Order" does', () => {
    const task = resultTask({
      category: RADIOLOGY_TASK.category,
      system: RADIOLOGY_TASK.system,
      code: RADIOLOGY_TASK.code.reviewFinalResultTask,
      basedOn: ['DiagnosticReport/rad-dr-1', 'ServiceRequest/rad-sr-1'],
      inputs: { [RADIOLOGY_TASK.input.appointmentId]: 'appt-1' },
    });
    // The item get-provider-journal builds for it (taskToJournalItem).
    const radiology = item({ kind: 'radiology', orderId: 'rad-sr-1', diagnosticReportId: 'rad-dr-1' });
    expect(journalItemLink(radiology)).toBe(fhirTaskToTask(task).action?.link);
    expect(journalItemLink(radiology)).toBe('/in-person/appt-1/radiology/rad-sr-1/order-details');
  });

  describe('after "Submit" on Match Unsolicited Test Results, the new review task', () => {
    const reviewTask = (code: string, serviceRequestId?: string): FhirTask =>
      resultTask({
        category: LAB_ORDER_TASK.category,
        system: LAB_ORDER_TASK.system,
        code,
        basedOn: ['DiagnosticReport/dr-1', ...(serviceRequestId ? [`ServiceRequest/${serviceRequestId}`] : [])],
        inputs: {
          [LAB_ORDER_TASK.input.testName]: 'CBC',
          [LAB_ORDER_TASK.input.drTag]: LabType.unsolicited,
          ...(serviceRequestId ? { [LAB_ORDER_TASK.input.appointmentId]: 'appt-1' } : {}),
        },
      });
    // The items get-provider-journal builds for them (taskToJournalItem): the order and visit only when one was picked.
    const lab = (code: string, toVisit: boolean): JournalItem =>
      item({
        kind: 'external-lab',
        code,
        diagnosticReportId: 'dr-1',
        orderId: toVisit ? 'sr-1' : undefined,
        appointmentId: toVisit ? 'appt-1' : undefined,
        encounterId: toVisit ? 'enc-1' : undefined,
        patientId: 'pat-1',
      });

    it('opens what the Tasks page’s "Go to Lab Test" opens, with a visit picked or "none"', () => {
      const final = LAB_ORDER_TASK.code.reviewFinalResult;
      expect(journalItemLink(lab(final, true))).toBe(fhirTaskToTask(reviewTask(final, 'sr-1')).action?.link);
      expect(journalItemLink(lab(final, false))).toBe(fhirTaskToTask(reviewTask(final)).action?.link);
      expect(journalItemLink(lab(final, false))).toBe('/unsolicited-results/dr-1/review');
    });

    it('opens what the Tasks page opens for a preliminary result matched to a visit', () => {
      const prelim = LAB_ORDER_TASK.code.reviewPreliminaryResult;
      expect(journalItemLink(lab(prelim, true))).toBe(fhirTaskToTask(reviewTask(prelim, 'sr-1')).action?.link);
    });
  });
});

describe("taskMenuAction offers the Tasks page's button", () => {
  it('offers Go to task only for a task made with New Task, as the Tasks page does', () => {
    expect(taskMenuAction(item({ category: MANUAL_TASK.category.other }))).toEqual({
      label: 'Go to task',
      href: '/in-person/appt-1',
    });
    // The Tasks page builds Go to task only for "New Task" categories; a result, a Support Chat request or the
    // eRX task gets its own button from its own ticket, and none until then.
    expect(taskMenuAction(item({ category: PATIENT_REQUEST_TASK.category }))).toBeUndefined();
    expect(taskMenuAction(item({ category: LAB_ORDER_TASK.category }))).toBeUndefined();
    expect(taskMenuAction(item({ category: ERX_TASK.category }))).toBeUndefined();
  });

  it("offers the eRX notifications task's Open DoseSpot, which opens no page", () => {
    expect(taskMenuAction(item({ kind: 'erx', label: 'Check eRX notifications' }))).toEqual({
      label: 'Open DoseSpot',
      dosespot: true,
    });
  });
});
