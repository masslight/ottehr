import type { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter } from 'fhir/r4b';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClinicalOystehrClient } from '../../src/shared/helpers';
import type { ZambdaInput } from '../../src/shared/types/common';

// init-telemed-session makes two telemed requests: it creates the meeting as the zambda, and joins it as the caller.

const APPOINTMENT_ID = '550e8400-e29b-41d4-a716-446655440000';
const USER_ID = '7d1f4c1e-2f39-4e0c-9d0b-6a4f8a1b2c3d';
const M2M_TOKEN = 'm2m-token';
const CALLER_TOKEN = 'caller-token';

const appointment: Appointment = {
  resourceType: 'Appointment',
  id: APPOINTMENT_ID,
  status: 'arrived',
  participant: [{ actor: { reference: 'Patient/patient-1' }, status: 'accepted' }],
};

const videoEncounter = (): Encounter => ({
  resourceType: 'Encounter',
  id: 'encounter-1',
  status: 'arrived',
  class: { code: 'VR' },
  appointment: [{ reference: `Appointment/${APPOINTMENT_ID}` }],
  extension: [
    {
      url: 'https://extensions.fhir.zapehr.com/encounter-virtual-service-pre-release',
      extension: [{ url: 'channelType', valueCoding: { code: 'chime-video-meetings' } }],
    },
  ],
});

const meetingData = { Attendee: { AttendeeId: 'attendee-1' }, Meeting: { MeetingId: 'meeting-1' } };

const mockFhirSearch = vi.fn();
const mockCreateMeeting = vi.fn();
const mockJoinMeeting = vi.fn();

const m2mClient = { fhir: { search: mockFhirSearch }, telemed: { createMeeting: mockCreateMeeting } };
const callerClient = { telemed: { joinMeeting: mockJoinMeeting } };

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token') };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createClinicalOystehrClient: vi.fn((token: string) => (token === 'm2m-token' ? m2mClient : callerClient)),
  };
});

vi.mock('../../src/shared/sentry', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn };
});

vi.mock('utils/lib/auth/user-auth.helper', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getRelatedPersonsForPatient: vi.fn().mockResolvedValue([{ resourceType: 'RelatedPerson', id: 'related-1' }]),
  };
});

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

let handler!: ZambdaHandler;

const secrets = { ENVIRONMENT: 'testing' };

const input = (): ZambdaInput => ({
  headers: { Authorization: `Bearer ${CALLER_TOKEN}` },
  body: JSON.stringify({ appointmentId: APPOINTMENT_ID, userId: USER_ID }),
  secrets,
});

describe('init-telemed-session', () => {
  beforeAll(async () => {
    ({ index: handler } = (await import('../../src/ehr/init-telemed-session/index')) as unknown as {
      index: ZambdaHandler;
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    mockFhirSearch.mockResolvedValue({ unbundle: () => [appointment, videoEncounter()] });
    mockCreateMeeting.mockImplementation(async ({ encounter }: { encounter: Encounter }) => ({ encounter }));
    mockJoinMeeting.mockResolvedValue(meetingData);
  });

  it('creates the meeting as the zambda, recording audio, with the patient’s related persons as participants', async () => {
    await handler(input());

    expect(mockCreateMeeting).toHaveBeenCalledTimes(1);
    expect(mockCreateMeeting).toHaveBeenCalledWith({
      encounter: { ...videoEncounter(), participant: [{ individual: { reference: 'RelatedPerson/related-1' } }] },
      recordAudio: true,
    });
  });

  it('joins the meeting as the caller and answers with what the caller needs to connect', async () => {
    const result = await handler(input());

    expect(createClinicalOystehrClient).toHaveBeenCalledWith(M2M_TOKEN, secrets);
    expect(createClinicalOystehrClient).toHaveBeenCalledWith(CALLER_TOKEN, secrets);
    expect(mockJoinMeeting).toHaveBeenCalledWith({ encounterId: 'encounter-1' });
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ meetingData, encounterId: 'encounter-1' });
  });

  it('fails with what the telemed service said when the meeting cannot be created', async () => {
    mockCreateMeeting.mockRejectedValue(new Error('Forbidden'));

    await expect(handler(input())).rejects.toThrow('Request failed to create a telemed video room: Forbidden');
    expect(mockJoinMeeting).not.toHaveBeenCalled();
  });

  it('fails with what the telemed service said when the caller may not join', async () => {
    mockJoinMeeting.mockRejectedValue(new Error('User is not a participant of the encounter'));

    await expect(handler(input())).rejects.toThrow(
      'Getting telemed token call failed: User is not a participant of the encounter'
    );
  });
});
