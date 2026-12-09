import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter } from 'fhir/r4b';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock factories are hoisted above the imports, so the shared mock fns are created via vi.hoisted.
const { getAuth0Token, getRelatedPersonsForPatient } = vi.hoisted(() => ({
  getAuth0Token: vi.fn(async () => 'mock-token'),
  getRelatedPersonsForPatient: vi.fn(async () => []),
}));

// Mock the declaring modules (never a re-export) so the helper runs offline.
vi.mock('../../src/shared/getAuth0Token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/getAuth0Token')>();
  return { ...actual, getAuth0Token };
});

vi.mock('utils/lib/auth/user-auth.helper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('utils/lib/auth/user-auth.helper')>();
  return { ...actual, getRelatedPersonsForPatient };
});

import { createVideoRoom } from '../../src/ehr/init-telemed-session/video-room-creation';

const secrets = { PROJECT_API: 'https://project-api.test' } as any;

const appointment: Appointment = {
  resourceType: 'Appointment',
  id: 'appt-1',
  status: 'arrived',
  participant: [{ actor: { reference: 'Patient/patient-1' }, status: 'accepted' }],
};

const videoEncounter: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-1',
  status: 'in-progress',
  class: { code: 'VR' },
};

const createdEncounter: Encounter = {
  ...videoEncounter,
  extension: [
    {
      url: 'https://extensions.fhir.zapehr.com/encounter-virtual-service-pre-release',
      extension: [
        { url: 'channelType', valueCoding: { code: 'twilio-conversations' } },
        { url: 'addressString', valueString: 'room-created' },
      ],
    },
  ],
};

const existingEncounter: Encounter = {
  ...videoEncounter,
  extension: [
    {
      url: 'https://extensions.fhir.zapehr.com/encounter-virtual-service-pre-release',
      extension: [
        { url: 'channelType', valueCoding: { code: 'twilio-conversations' } },
        { url: 'addressString', valueString: 'room-already-live' },
      ],
    },
  ],
};

const response = (status: number, body?: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 409 ? 'Conflict' : status === 500 ? 'Internal Server Error' : 'OK',
    json: async () => body,
  }) as Response;

describe('createVideoRoom', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let fhirGet: ReturnType<typeof vi.fn>;
  let oystehr: Oystehr;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fhirGet = vi.fn();
    oystehr = { fhir: { get: fhirGet } } as unknown as Oystehr;
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('returns the newly created encounter when the meeting is provisioned (201)', async () => {
    fetchMock.mockResolvedValue(response(201, { encounter: createdEncounter }));

    const result = await createVideoRoom(appointment, videoEncounter, oystehr, secrets);

    expect(result).toEqual(createdEncounter);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://project-api.test/telemed/v2/meeting', expect.anything());
    // No conflict, so we never re-read the encounter from FHIR.
    expect(fhirGet).not.toHaveBeenCalled();
  });

  it('reuses the existing room on 409 Conflict by re-reading the encounter instead of throwing', async () => {
    // Oystehr refuses to recreate a live room — this is the HOST-1263 crash path.
    fetchMock.mockResolvedValue(response(409));
    fhirGet.mockResolvedValue(existingEncounter);

    const result = await createVideoRoom(appointment, videoEncounter, oystehr, secrets);

    expect(result).toEqual(existingEncounter);
    expect(fhirGet).toHaveBeenCalledTimes(1);
    expect(fhirGet).toHaveBeenCalledWith({ resourceType: 'Encounter', id: 'enc-1' });
  });

  it('still throws on other non-OK responses (e.g. 500)', async () => {
    fetchMock.mockResolvedValue(response(500));

    await expect(createVideoRoom(appointment, videoEncounter, oystehr, secrets)).rejects.toThrow(
      'Request failed to create a telemed video room: Internal Server Error'
    );
    expect(fhirGet).not.toHaveBeenCalled();
  });

  it('throws a clear error on 409 when the video encounter has no id to re-read', async () => {
    fetchMock.mockResolvedValue(response(409));

    await expect(createVideoRoom(appointment, { ...videoEncounter, id: undefined }, oystehr, secrets)).rejects.toThrow(
      'Cannot reuse an existing telemed video room without the video encounter id'
    );
    expect(fhirGet).not.toHaveBeenCalled();
  });
});
