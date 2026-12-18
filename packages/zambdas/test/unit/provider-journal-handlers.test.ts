import type { APIGatewayProxyResult } from 'aws-lambda';
import { INTAKE_PAPERWORK_QR_TAG, PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { ALL_EHR_STAFF_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { APIErrorCode, NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
    });
    const [encounterSearch] = mockGetAllPages.mock.calls[0];
    expect(encounterSearch.resourceType).toBe('Encounter');
    expect(encounterSearch.params).toEqual(
      expect.arrayContaining([{ name: 'participant', value: `Practitioner/${PRACTITIONER_ID}` }])
    );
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
