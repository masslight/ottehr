import { DME_TASK } from 'utils/lib/types/api/dme.types';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import { ERX_TASK, FAX_TASK, MANUAL_TASK, PATIENT_REQUEST_TASK } from 'utils/lib/types/data/tasks/types';
import { describe, expect, it } from 'vitest';
import { journalItemLink, taskMenuAction } from '../../src/features/journal/helpers/journalHelpers';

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
});
