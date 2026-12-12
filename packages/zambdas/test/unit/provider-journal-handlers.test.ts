import type { APIGatewayProxyResult } from 'aws-lambda';
import { Task } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  INTAKE_PAPERWORK_QR_TAG,
  PRIVATE_EXTENSION_BASE_URL,
  TASK_ASSIGNED_DATE_TIME_EXTENSION_URL,
} from 'utils/lib/fhir/constants';
import { JournalItem, JournalRow } from 'utils/lib/types/api/provider-journal.types';
import { SUPPORT_CHAT_THREAD_SYSTEM, SUPPORT_CHAT_UNREAD_TAG } from 'utils/lib/types/api/support-chat.types';
import { ALL_EHR_STAFF_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import { MANUAL_TASK, PATIENT_REQUEST_TASK, RADIOLOGY_TASK } from 'utils/lib/types/data/tasks/types';
import { APIErrorCode, NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClinicalOystehrClient } from '../../src/shared/helpers';
import { createTask } from '../../src/shared/tasks';
import type { ZambdaInput } from '../../src/shared/types/common';

const { mockRequireRole, mockPractitionerRoles, mockGetAllPages } = vi.hoisted(() => ({
  mockRequireRole: vi.fn(),
  mockPractitionerRoles: vi.fn(),
  mockGetAllPages: vi.fn(),
}));
vi.mock('utils/lib/fhir/getAllFhirSearchPages', () => ({ getAllFhirSearchPages: mockGetAllPages }));
vi.mock('../../src/shared/auth', () => ({
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m'),
  getUserToken: vi.fn(() => 'user-token'),
  requireUserWithRole: mockRequireRole,
  getPractitionerRoles: mockPractitionerRoles,
}));
vi.mock('../../src/shared/sentry', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn };
});
const mockFhir = { get: vi.fn(), patch: vi.fn(), search: vi.fn() };
vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, createClinicalOystehrClient: vi.fn(() => ({ fhir: mockFhir })) };
});

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const PRACTITIONER_ID = '6f1c1c2e-1111-4a5a-9c2b-000000000001';
const TASK_ID = '6f1c1c2e-2222-4a5a-9c2b-000000000002';
const STAFF_USER = { id: 'user-1', profile: `Practitioner/${PRACTITIONER_ID}`, roles: [{ name: RoleType.Staff }] };

const call = (handler: Handler, body: unknown): Promise<APIGatewayProxyResult> =>
  handler({
    headers: { Authorization: 'Bearer user-token' },
    body: JSON.stringify(body),
    secrets: { ENVIRONMENT: 'testing' },
  });

describe('get-provider-journal access', () => {
  let handler!: Handler;
  beforeAll(async () => {
    handler = (await import('../../src/ehr/provider-journal/get-provider-journal/index')).index as Handler;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue(STAFF_USER);
    mockGetAllPages.mockResolvedValue([]);
    mockFhir.search.mockResolvedValue({ unbundle: () => [] });
  });

  it('requires an EHR staff role before reading any patient data', async () => {
    mockRequireRole.mockRejectedValue(NOT_AUTHORIZED);
    await expect(
      call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' })
    ).rejects.toMatchObject({
      code: APIErrorCode.NOT_AUTHORIZED,
    });
    expect(mockRequireRole).toHaveBeenCalledWith('user-token', expect.anything(), ALL_EHR_STAFF_ROLES);
    // The target's role lookup may already have started; no FHIR search has.
    expect(mockGetAllPages).not.toHaveBeenCalled();
  });

  it.each([
    ['is not a Provider or Clinician', (): void => void mockPractitionerRoles.mockResolvedValue([RoleType.Staff])],
    ['lookup fails', (): void => void mockPractitionerRoles.mockRejectedValue(new Error('IAM down'))],
  ])('tells a caller who is not staff only "not authorized" when the target %s', async (_case, setUp) => {
    setUp();
    // The target's lookup settles before the caller's check does.
    mockRequireRole.mockImplementation(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(NOT_AUTHORIZED), 10))
    );
    await expect(
      call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' })
    ).rejects.toMatchObject({ code: APIErrorCode.NOT_AUTHORIZED });
    expect(mockPractitionerRoles).toHaveBeenCalled();
    expect(mockGetAllPages).not.toHaveBeenCalled();
  });

  it('rejects a target who is neither a Provider nor a Clinician (the picker is not trusted)', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Staff]);
    await expect(
      call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' })
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
    });
    expect(mockGetAllPages).not.toHaveBeenCalled();
  });

  it('rejects a malformed practitioner id and an invalid timezone', async () => {
    await expect(
      call(handler, { practitionerId: 'Practitioner/abc', timezone: 'America/New_York' })
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
    });
    await expect(call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'Mars/Olympus' })).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
    });
  });

  it('builds a provider journal for a Provider and only searches by the practitioner id the server validated', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    const result = await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' });
    expect(JSON.parse(result.body)).toMatchObject({
      kind: 'provider',
      comingUp: [],
      today: [],
      recent: [],
      notTied: [],
    });
    const [encounterSearch] = mockGetAllPages.mock.calls[0];
    expect(encounterSearch.resourceType).toBe('Encounter');
    expect(encounterSearch.params).toEqual(
      expect.arrayContaining([{ name: 'participant', value: `Practitioner/${PRACTITIONER_ID}` }])
    );
  });

  it('includes task results with the untyped Task:based-on (FHIR refuses the typed form with a 400)', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' });
    const includes = mockGetAllPages.mock.calls
      .filter(([search]) => search.resourceType === 'Task')
      .flatMap(([search]) => search.params.filter((p: { name: string }) => p.name === '_include'))
      .map((p: { value: string }) => p.value);
    expect(includes).toContain('Task:based-on');
    expect(includes.filter((value: string) => value.startsWith('Task:based-on:'))).toEqual([]);
  });

  it('also reads a provider’s open visits of any age, for notes still to sign', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' });
    const openVisitSearch = mockGetAllPages.mock.calls
      .map(([search]) => search)
      .find(
        (search) =>
          search.resourceType === 'Encounter' &&
          search.params.some((p: { name: string; value: string }) => p.name === 'status' && p.value === 'in-progress')
      );
    expect(openVisitSearch?.params).toEqual(
      expect.arrayContaining([{ name: 'participant', value: `Practitioner/${PRACTITIONER_ID}` }])
    );
    expect(openVisitSearch?.params.some((p: { name: string }) => p.name === 'appointment.date')).toBe(false);
  });

  it('reads visits older than the past week only for patients with a to-do, without their phones', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    const PATIENT_ID = '6f1c1c2e-3333-4a5a-9c2b-000000000003';
    const attender = (end?: string): object => ({
      type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND' }] }],
      individual: { reference: `Practitioner/${PRACTITIONER_ID}` },
      period: { start: '2026-01-01T00:00:00Z', ...(end && { end }) },
    });
    const visit = (id: string, daysAgo: number, encounterStatus: string, appointmentStatus: string): object[] => [
      {
        resourceType: 'Encounter',
        id: `enc-${id}`,
        status: encounterStatus,
        subject: { reference: `Patient/${PATIENT_ID}` },
        appointment: [{ reference: `Appointment/appt-${id}` }],
        participant: [attender(encounterStatus === 'finished' ? '2026-01-01T01:00:00Z' : undefined)],
      },
      {
        resourceType: 'Appointment',
        id: `appt-${id}`,
        status: appointmentStatus,
        start: DateTime.now().minus({ days: daysAgo }).toUTC().toISO()!,
      },
    ];
    const seenVisit = visit('seen', 20, 'finished', 'fulfilled');
    const seenAt = (seenVisit[1] as { start: string }).start;
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType !== 'Encounter') return [];
      // An unsigned note from a month ago, on the any-age search of unfinished visits.
      if (has('status'))
        return [...visit('open', 30, 'in-progress', 'fulfilled'), { resourceType: 'Patient', id: PATIENT_ID }];
      if (has('subject')) return seenVisit;
      return [];
    });

    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    expect(journal.recent).toHaveLength(1);
    expect(journal.recent[0].lastSeen).toBe(seenAt);
    const encounterSearches = mockGetAllPages.mock.calls
      .map(([search]) => search)
      .filter((search) => search.resourceType === 'Encounter');
    const older = encounterSearches.filter((search) =>
      search.params.some((p: { name: string }) => p.name === 'subject')
    );
    expect(older).toHaveLength(1);
    expect(older[0].params).toEqual(
      expect.arrayContaining([
        { name: 'participant', value: `Practitioner/${PRACTITIONER_ID}` },
        { name: 'subject', value: `Patient/${PATIENT_ID}` },
      ])
    );
    expect(older[0].params.filter((p: { name: string }) => p.name.includes('include'))).toEqual([
      { name: '_include', value: 'Encounter:appointment' },
    ]);
    // The full search with patients and phones covers only today and the past week.
    const week = encounterSearches.find((search) =>
      search.params.some((p: { name: string }) => p.name === 'appointment.date')
    );
    const from = week?.params.find((p: { name: string; value: string }) => p.value.startsWith('ge'))?.value;
    expect(from?.slice(2)).toBe(DateTime.now().toUTC().minus({ days: 7 }).startOf('day').toISO());
  });

  it.each([
    ['a pre-visit lab on a visit months ago', { months: -4 }, 'fulfilled', LAB_ORDER_TASK.category],
    ['a text linked to an upcoming booking', { days: 7 }, 'booked', PATIENT_REQUEST_TASK.category],
  ] as const)('keeps open tasks on this person’s visits of any date: %s', async (_case, offset, status, category) => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    const start = DateTime.now().plus(offset).toUTC().toISO()!;
    const visit = [
      {
        resourceType: 'Encounter',
        id: 'enc-1',
        status: status === 'booked' ? 'planned' : 'finished',
        subject: { reference: 'Patient/pat-1' },
        appointment: [{ reference: 'Appointment/appt-1' }],
        participant: [
          {
            type: [
              { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND' }] },
            ],
            individual: { reference: `Practitioner/${PRACTITIONER_ID}` },
          },
        ],
      },
      { resourceType: 'Appointment', id: 'appt-1', status, start },
    ];
    const task = { ...createTask({ category, title: 'Open task', encounterId: 'enc-1' }), id: 'task-1' };
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('encounter.participant')) return [task, ...visit];
      if (resourceType === 'Patient') return [{ resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Lee'] }] }];
      return [];
    });
    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    expect(journal.recent.map((row: JournalRow) => row.items.map((item) => item.id))).toEqual([['task-1']]);
    const chained = mockGetAllPages.mock.calls.find(([search]) =>
      search.params.some((p: { name: string }) => p.name === 'encounter.participant')
    )?.[0];
    expect(chained.params).toEqual(
      expect.arrayContaining([{ name: 'encounter.participant', value: `Practitioner/${PRACTITIONER_ID}` }])
    );
  });

  it('flags unread texts, and leaves phone labels to get-journal-phone-labels', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    const owned = {
      ...createTask({ category: MANUAL_TASK.category.other, title: 'Call' }),
      id: 'task-1',
      owner: { reference: `Practitioner/${PRACTITIONER_ID}` },
      input: [
        { type: { coding: [{ code: MANUAL_TASK.input.patient }] }, valueReference: { reference: 'Patient/pat-1' } },
      ],
    };
    const text = {
      ...createTask({ category: PATIENT_REQUEST_TASK.category, title: 'Text message from Ava Chen' }),
      id: 'task-text',
      owner: { reference: `Practitioner/${PRACTITIONER_ID}` },
      code: { coding: [{ system: PATIENT_REQUEST_TASK.system, code: PATIENT_REQUEST_TASK.code.textMessage }] },
      input: owned.input,
    };
    const booking = {
      resourceType: 'Appointment',
      id: 'appt-1',
      start: '2026-11-01T15:00:00.000Z',
      participant: [{ actor: { reference: 'Patient/pat-1' } }],
      meta: { tag: [{ system: CREATED_BY_SYSTEM, display: 'Patient (410) 555-0123' }] },
    };
    const intake = {
      resourceType: 'QuestionnaireResponse',
      encounter: { reference: 'Encounter/enc-1' },
      meta: { tag: [INTAKE_PAPERWORK_QR_TAG] },
      item: [
        { linkId: 'full-name', answer: [{ valueString: 'Mei Chen' }] },
        { linkId: 'consent-form-signer-relationship', answer: [{ valueString: 'Parent' }] },
      ],
    };
    const accountPhone = {
      resourceType: 'RelatedPerson',
      id: 'rp-1',
      patient: { reference: 'Patient/pat-1' },
      relationship: [
        { coding: [{ system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`, code: 'user-relatedperson' }] },
      ],
      telecom: [{ system: 'sms', value: '+14105550123' }],
    };
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('owner')) return [owned, text];
      if (resourceType === 'Patient')
        return [{ resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Ava'], family: 'Chen' }] }, accountPhone];
      if (resourceType === 'Appointment') return [booking];
      if (resourceType === 'Encounter' && has('appointment'))
        return [{ resourceType: 'Encounter', id: 'enc-1', appointment: [{ reference: 'Appointment/appt-1' }] }, intake];
      return [];
    });
    // The tracking board's search: SMS Communications from the account phone numbers, with their senders.
    const unreadText = {
      resourceType: 'Communication',
      id: 'sms-1',
      status: 'completed',
      sender: { reference: 'RelatedPerson/rp-1' },
    };
    mockFhir.search.mockResolvedValue({ unbundle: () => [unreadText, accountPhone] });
    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    expect(journal.notTied[0].patient.phones).toEqual([
      { number: '+14105550123', recipientResourceUri: 'RelatedPerson/rp-1' },
    ]);
    // Reading every booking of every shown patient made the journal slow; the side column asks for one patient.
    expect(mockGetAllPages.mock.calls.some(([search]) => search.resourceType === 'Appointment')).toBe(false);
    expect(journal.notTied[0].patient.hasUnreadTexts).toBe(true);
    const textItem = journal.notTied
      .flatMap((row: JournalRow) => row.items)
      .find((i: JournalItem) => i.id === 'task-text');
    expect(textItem).toMatchObject({ label: 'Reply to text', unread: true });
    expect(mockFhir.search.mock.calls[0][0]).toMatchObject({ resourceType: 'Communication' });
  });

  it('dates each "Reply to patient message" from its own thread’s newest unread patient message, in one search', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    const threadA = { system: SUPPORT_CHAT_THREAD_SYSTEM, code: '6f1c1c2e-5555-4a5a-9c2b-00000000000a' };
    const threadB = { system: SUPPORT_CHAT_THREAD_SYSTEM, code: '6f1c1c2e-5555-4a5a-9c2b-00000000000b' };
    const request = (id: string, thread: object): object => ({
      ...createTask({ category: PATIENT_REQUEST_TASK.category, title: 'Prescription Refill for Ava Chen' }),
      id,
      authoredOn: '2026-11-05T12:00:00.000Z',
      owner: { reference: `Practitioner/${PRACTITIONER_ID}` },
      meta: { tag: [{ code: 'task' }, thread, SUPPORT_CHAT_UNREAD_TAG] },
    });
    const message = (id: string, thread: object, sent: string, sender?: string): object => ({
      resourceType: 'Communication',
      id,
      status: 'in-progress',
      sent,
      meta: { tag: [thread] },
      sender: sender ? { reference: sender } : undefined,
    });
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('owner')) return [request('task-a', threadA), request('task-b', threadB)];
      if (resourceType === 'Communication')
        return [
          message('m1', threadA, '2026-11-07T14:00:00.000Z', 'RelatedPerson/rp-1'),
          message('m2', threadA, '2026-11-07T14:50:00.000Z', 'RelatedPerson/rp-1'),
          // Staff and bot messages aren't the patient writing.
          message('m3', threadA, '2026-11-07T14:55:00.000Z', 'Practitioner/p-1'),
          message('m4', threadA, '2026-11-07T14:56:00.000Z'),
          message('m5', threadB, '2026-11-06T09:00:00.000Z', 'RelatedPerson/rp-2'),
        ];
      return [];
    });
    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    const items = journal.notTied.flatMap((row: JournalRow) => row.items);
    expect(items.find((i: JournalItem) => i.id === 'task-a')).toMatchObject({
      label: 'Reply to patient message',
      when: 'received',
      since: '2026-11-07T14:50:00.000Z',
    });
    expect(items.find((i: JournalItem) => i.id === 'task-b')).toMatchObject({ since: '2026-11-06T09:00:00.000Z' });
    const searches = mockGetAllPages.mock.calls.filter(([search]) => search.resourceType === 'Communication');
    expect(searches).toHaveLength(1);
    expect(searches[0][0].params).toEqual(
      expect.arrayContaining([
        {
          name: '_tag',
          value: `${SUPPORT_CHAT_THREAD_SYSTEM}|${threadA.code},${SUPPORT_CHAT_THREAD_SYSTEM}|${threadB.code}`,
        },
      ])
    );
  });

  const LOC_MAIN = '6f1c1c2e-3333-4a5a-9c2b-000000000003';
  const LOC_OLD = '6f1c1c2e-4444-4a5a-9c2b-000000000004';
  const followUp = (id: string, authoredOn: string, locationId?: string): Task => ({
    ...createTask({
      category: MANUAL_TASK.category.patientFollowUp,
      title: 'Call Helen',
      location: locationId ? { id: locationId, name: locationId } : undefined,
    }),
    id,
    authoredOn,
    owner: { reference: `Practitioner/${PRACTITIONER_ID}` },
    input: [
      { type: { coding: [{ code: MANUAL_TASK.input.patient }] }, valueReference: { reference: 'Patient/pat-1' } },
    ],
  });
  const location = (id: string, phone: string): object => ({
    resourceType: 'Location',
    id,
    name: id,
    address: { line: ['1 Main St'] },
    telecom: [{ system: 'phone', value: phone }],
  });

  it('gives a row with no visit its newest to-do’s own Location, in the one Location search', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('owner'))
        return [
          followUp('task-old', '2026-11-01T12:00:00Z', LOC_OLD),
          followUp('task-new', '2026-11-19T12:00:00Z', LOC_MAIN),
        ];
      if (resourceType === 'Patient') return [{ resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Helen'] }] }];
      if (resourceType === 'Location') return [location(LOC_MAIN, '+19195550100')];
      return [];
    });
    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    expect(journal.notTied[0].location).toEqual({
      resourceType: 'Location',
      id: LOC_MAIN,
      name: LOC_MAIN,
      telecom: [{ system: 'phone', value: '+19195550100' }],
    });
    const locationSearches = mockGetAllPages.mock.calls.filter(([search]) => search.resourceType === 'Location');
    expect(locationSearches.map(([search]) => search.params)).toEqual([[{ name: '_id', value: LOC_MAIN }]]);
  });

  it('takes the newest to-do that has a Location when the newest has none', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('owner'))
        return [followUp('task-old', '2026-11-01T12:00:00Z', LOC_OLD), followUp('task-new', '2026-11-19T12:00:00Z')];
      if (resourceType === 'Patient') return [{ resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Helen'] }] }];
      if (resourceType === 'Location') return [location(LOC_OLD, '+19195550111')];
      return [];
    });
    const journal = JSON.parse((await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' })).body);
    expect(journal.notTied[0].items.map((item: JournalItem) => item.taskId)).toEqual(['task-new', 'task-old']);
    expect(journal.notTied[0].location?.id).toBe(LOC_OLD);
  });

  it('leaves a malformed to-do Location id out of the Location search (FHIR refuses a non-UUID _id with a 400)', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Provider]);
    mockGetAllPages.mockImplementation(async ({ resourceType, params }) => {
      const has = (name: string): boolean => params.some((p: { name: string }) => p.name === name);
      if (resourceType === 'Task' && has('owner')) return [followUp('task-new', '2026-11-19T12:00:00Z', 'not a uuid!')];
      if (resourceType === 'Patient') return [{ resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Helen'] }] }];
      if (resourceType === 'Location') throw new Error('400 Valid UUID value expected');
      return [];
    });
    const response = await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'UTC' });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).notTied[0].location).toBeUndefined();
  });

  it('builds a clinician journal for a Clinician', async () => {
    mockPractitionerRoles.mockResolvedValue([RoleType.Clinician]);
    const result = await call(handler, { practitionerId: PRACTITIONER_ID, timezone: 'America/New_York' });
    expect(JSON.parse(result.body).kind).toBe('clinician');
  });
});

describe('get-journal-phone-labels', () => {
  let handler!: Handler;
  const PATIENT_ID = '6f1c1c2e-6666-4a5a-9c2b-000000000006';
  beforeAll(async () => {
    handler = (await import('../../src/ehr/provider-journal/get-journal-phone-labels/index')).index as Handler;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue(STAFF_USER);
    mockGetAllPages.mockResolvedValue([]);
  });

  it('requires an EHR staff role before reading anything, and a valid patient id', async () => {
    mockRequireRole.mockRejectedValue(NOT_AUTHORIZED);
    await expect(call(handler, { patientId: PATIENT_ID })).rejects.toMatchObject({ code: APIErrorCode.NOT_AUTHORIZED });
    expect(mockRequireRole).toHaveBeenCalledWith('user-token', expect.anything(), ALL_EHR_STAFF_ROLES);
    expect(mockGetAllPages).not.toHaveBeenCalled();
    mockRequireRole.mockResolvedValue(STAFF_USER);
    await expect(call(handler, { patientId: 'Patient/x,Patient/y' })).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
    });
  });

  it('answers an unknown patient the same as one with no labels', async () => {
    const result = await call(handler, { patientId: PATIENT_ID });
    expect(JSON.parse(result.body)).toEqual({ labels: [] });
  });

  it('labels each account phone with the consent signer of the newest visit that phone booked', async () => {
    const accountPhone = (id: string, phone: string): object => ({
      resourceType: 'RelatedPerson',
      id,
      patient: { reference: `Patient/${PATIENT_ID}` },
      relationship: [
        { coding: [{ system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`, code: 'user-relatedperson' }] },
      ],
      telecom: [{ system: 'sms', value: phone }],
    });
    const booking = (id: string, start: string, phone: string): object => ({
      resourceType: 'Appointment',
      id,
      start,
      participant: [{ actor: { reference: `Patient/${PATIENT_ID}` } }],
      meta: { tag: [{ system: CREATED_BY_SYSTEM, display: `Patient ${phone}` }] },
    });
    const intake = (encounterId: string, name: string): object => ({
      resourceType: 'QuestionnaireResponse',
      encounter: { reference: `Encounter/${encounterId}` },
      meta: { tag: [INTAKE_PAPERWORK_QR_TAG] },
      item: [
        { linkId: 'full-name', answer: [{ valueString: name }] },
        { linkId: 'consent-form-signer-relationship', answer: [{ valueString: 'Parent' }] },
      ],
    });
    mockGetAllPages.mockImplementation(async ({ resourceType }) => {
      if (resourceType === 'Patient')
        return [
          { resourceType: 'Patient', id: PATIENT_ID },
          accountPhone('rp-1', '+14105550123'),
          accountPhone('rp-2', '+14105550124'),
        ];
      if (resourceType === 'Appointment')
        return [
          booking('appt-old', '2026-10-01T15:00:00.000Z', '(410) 555-0123'),
          booking('appt-new', '2026-11-01T15:00:00.000Z', '(410) 555-0123'),
        ];
      if (resourceType === 'Encounter')
        return [
          { resourceType: 'Encounter', id: 'enc-new', appointment: [{ reference: 'Appointment/appt-new' }] },
          intake('enc-new', 'Mei Chen'),
        ];
      return [];
    });
    const result = JSON.parse((await call(handler, { patientId: PATIENT_ID })).body);
    expect(result).toEqual({ labels: [{ recipientResourceUri: 'RelatedPerson/rp-1', signer: 'Mei Chen (Parent)' }] });
    const searches = mockGetAllPages.mock.calls.map(([search]) => search);
    expect(searches.find((s) => s.resourceType === 'Appointment').params).toEqual([
      { name: 'actor', value: `Patient/${PATIENT_ID}` },
    ]);
    // Only the newest booking each phone made is read; rp-2 booked nothing.
    expect(searches.find((s) => s.resourceType === 'Encounter').params).toEqual(
      expect.arrayContaining([{ name: 'appointment', value: 'Appointment/appt-new' }])
    );
  });
});

describe('complete-journal-task', () => {
  let handler!: Handler;
  const openTask = (overrides: Partial<Task> = {}): Task => ({
    ...createTask({ category: 'manual-patient-follow-up', title: 'Call about culture results' }),
    id: TASK_ID,
    meta: { tag: [{ code: 'task' }], versionId: '2' },
    owner: { reference: `Practitioner/${PRACTITIONER_ID}` },
    ...overrides,
  });

  beforeAll(async () => {
    handler = (await import('../../src/ehr/provider-journal/complete-journal-task/index')).index as Handler;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue(STAFF_USER);
    mockFhir.get.mockImplementation(async ({ resourceType }: { resourceType: string }) =>
      resourceType === 'Task'
        ? openTask()
        : { resourceType: 'Practitioner', id: PRACTITIONER_ID, name: [{ given: ['Sam'], family: 'Staff' }] }
    );
    mockFhir.patch.mockResolvedValue({});
  });

  it('requires an EHR staff role (the same access as the Tasks page)', async () => {
    mockRequireRole.mockRejectedValue(NOT_AUTHORIZED);
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.NOT_AUTHORIZED });
    expect(mockRequireRole).toHaveBeenCalledWith('user-token', expect.anything(), ALL_EHR_STAFF_ROLES);
    expect(mockFhir.patch).not.toHaveBeenCalled();
  });

  it('completes exactly like the Tasks page: the caller’s own token, status only, version-checked', async () => {
    const result = await call(handler, { taskId: TASK_ID });
    expect(JSON.parse(result.body)).toEqual({ taskId: TASK_ID, status: 'completed' });
    // Written as the signed-in user, so FHIR records who completed it and their access policy applies.
    expect(vi.mocked(createClinicalOystehrClient).mock.calls.map(([token]) => token)).toEqual(['user-token']);
    const [patch, options] = mockFhir.patch.mock.calls[0];
    expect(patch).toEqual({
      resourceType: 'Task',
      id: TASK_ID,
      operations: [{ op: 'replace', path: '/status', value: 'completed' }],
    });
    expect(options).toEqual({ optimisticLockingVersionId: '2' });
  });

  it('assigns an unassigned task to the caller and completes it in one update, like Assign me then Complete', async () => {
    mockFhir.get.mockImplementation(async ({ resourceType }: { resourceType: string }) =>
      resourceType === 'Task'
        ? openTask({ owner: undefined })
        : { resourceType: 'Practitioner', id: PRACTITIONER_ID, name: [{ given: ['Sam'], family: 'Staff' }] }
    );
    const result = await call(handler, { taskId: TASK_ID });
    expect(JSON.parse(result.body)).toEqual({ taskId: TASK_ID, status: 'completed' });
    expect(mockFhir.get).toHaveBeenCalledWith({ resourceType: 'Practitioner', id: PRACTITIONER_ID });
    const [patch, options] = mockFhir.patch.mock.calls[0];
    expect(patch.operations).toEqual([
      {
        op: 'add',
        path: '/owner',
        value: {
          reference: `Practitioner/${PRACTITIONER_ID}`,
          display: 'Sam Staff',
          extension: [{ url: TASK_ASSIGNED_DATE_TIME_EXTENSION_URL, valueDateTime: expect.any(String) }],
        },
      },
      { op: 'replace', path: '/status', value: 'completed' },
    ]);
    expect(options).toEqual({ optimisticLockingVersionId: '2' });
  });

  it('refuses a task assigned to someone else, like the Tasks page’s Complete', async () => {
    mockFhir.get.mockResolvedValue(openTask({ owner: { reference: 'Practitioner/someone-else' } }));
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    mockRequireRole.mockResolvedValue({ ...STAFF_USER, profile: undefined });
    mockFhir.get.mockResolvedValue(openTask({ owner: undefined }));
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    expect(mockFhir.patch).not.toHaveBeenCalled();
  });

  it('passes on the caller’s own access policy refusing the task', async () => {
    mockFhir.patch.mockRejectedValue({ code: 403 });
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.NOT_AUTHORIZED });
  });

  it('refuses tasks that are not open board tasks', async () => {
    mockFhir.get.mockResolvedValue(openTask({ status: 'completed' }));
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    mockFhir.get.mockResolvedValue(openTask({ meta: { tag: [] } }));
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    expect(mockFhir.patch).not.toHaveBeenCalled();
  });

  it('refuses result reviews and other non Patient Follow-up tasks (the Tasks page cannot complete them either)', async () => {
    for (const category of [LAB_ORDER_TASK.category, RADIOLOGY_TASK.category, MANUAL_TASK.category.other]) {
      mockFhir.get.mockResolvedValue({ ...openTask(), ...createTask({ category, title: 'Review CBC' }), id: TASK_ID });
      await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    }
    expect(mockFhir.patch).not.toHaveBeenCalled();
  });

  it('completes a text task assigned to the caller (Free Form "Mark … done")', async () => {
    mockFhir.get.mockResolvedValue({
      ...openTask(),
      ...createTask({ category: PATIENT_REQUEST_TASK.category, title: 'Text message from Robert Hill' }),
      code: { coding: [{ system: PATIENT_REQUEST_TASK.system, code: PATIENT_REQUEST_TASK.code.textMessage }] },
      id: TASK_ID,
    });
    await call(handler, { taskId: TASK_ID });
    expect(mockFhir.patch).toHaveBeenCalledTimes(1);
  });

  it('refuses a Patient Request that is not a text (a portal request closes in Support Chat)', async () => {
    mockFhir.get.mockResolvedValue({
      ...openTask(),
      ...createTask({ category: PATIENT_REQUEST_TASK.category, title: 'Portal message' }),
      id: TASK_ID,
    });
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    expect(mockFhir.patch).not.toHaveBeenCalled();
  });

  it('reports a concurrent change instead of overwriting it', async () => {
    mockFhir.patch.mockRejectedValue({ code: 412, message: 'Precondition Failed' });
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({ code: APIErrorCode.CONCURRENT_UPDATE });
  });

  it('maps a missing task to a not-found error', async () => {
    mockFhir.get.mockRejectedValue({ code: 404 });
    await expect(call(handler, { taskId: TASK_ID })).rejects.toMatchObject({
      code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND,
    });
  });
});
