import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter } from 'fhir/r4b';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock factories are hoisted above the imports, so the shared mock fns are created via vi.hoisted.
const { getRelatedPersonsForPatient } = vi.hoisted(() => ({
  getRelatedPersonsForPatient: vi.fn(async () => []),
}));

// Mock the declaring module (never a re-export) so the helper runs offline.
vi.mock('utils/lib/auth/user-auth.helper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('utils/lib/auth/user-auth.helper')>();
  return { ...actual, getRelatedPersonsForPatient };
});

import { createVideoRoom } from '../../src/ehr/init-telemed-session/video-room-creation';

const PROJECT_API = 'https://testing.project-api.zapehr.com/v1';
const TOKEN = 'zambda-token';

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

// The meeting is created through the SDK, which is handed real responses: how it was answered is read from the
// error the SDK makes of them.
const response = (status: number, body: unknown = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('createVideoRoom', () => {
  const fetchMock = vi.fn(async (_request: Request) => response(200));
  let fhirGet: ReturnType<typeof vi.fn>;
  let oystehr: Oystehr;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    // The zambda's own client: a real one, so the SDK sends the meeting request and builds the error.
    oystehr = new Oystehr({ accessToken: TOKEN, projectApiUrl: PROJECT_API });
    fhirGet = vi.fn();
    oystehr.fhir.get = fhirGet as unknown as Oystehr['fhir']['get'];
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('returns the newly created encounter when the meeting is provisioned (201)', async () => {
    fetchMock.mockResolvedValue(response(201, { encounter: createdEncounter }));

    const result = await createVideoRoom(appointment, videoEncounter, oystehr);

    expect(result).toEqual(createdEncounter);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0];
    expect(request.url).toBe(`${PROJECT_API}/telemed/v2/meeting`);
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(await request.json()).toEqual({ encounter: videoEncounter, recordAudio: true });
    // No conflict, so we never re-read the encounter from FHIR.
    expect(fhirGet).not.toHaveBeenCalled();
  });

  it('reuses the existing room on 409 Conflict by re-reading the encounter instead of throwing', async () => {
    // Oystehr refuses to recreate a live room — this is the HOST-1263 crash path.
    fetchMock.mockResolvedValue(response(409, { message: 'Conflict' }));
    fhirGet.mockResolvedValue(existingEncounter);

    const result = await createVideoRoom(appointment, videoEncounter, oystehr);

    expect(result).toEqual(existingEncounter);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fhirGet).toHaveBeenCalledTimes(1);
    expect(fhirGet).toHaveBeenCalledWith({ resourceType: 'Encounter', id: 'enc-1' });
  });

  it('reuses the existing room when the 409 body carries a code of its own', async () => {
    // The SDK's error takes its `code` from the response body when there is one, so its `statusCode` is what is read.
    fetchMock.mockResolvedValue(response(409, { message: 'Meeting already exists', code: 4090 }));
    fhirGet.mockResolvedValue(existingEncounter);

    await expect(createVideoRoom(appointment, videoEncounter, oystehr)).resolves.toEqual(existingEncounter);
  });

  it('still throws on other refusals (e.g. 403), with what the telemed service said', async () => {
    fetchMock.mockResolvedValue(response(403, { message: 'Forbidden' }));

    await expect(createVideoRoom(appointment, videoEncounter, oystehr)).rejects.toThrow(
      'Request failed to create a telemed video room: Forbidden'
    );
    expect(fhirGet).not.toHaveBeenCalled();
  });

  it('throws a clear error on 409 when the video encounter has no id to re-read', async () => {
    fetchMock.mockResolvedValue(response(409, { message: 'Conflict' }));

    await expect(createVideoRoom(appointment, { ...videoEncounter, id: undefined }, oystehr)).rejects.toThrow(
      'Cannot reuse an existing telemed video room without the video encounter id'
    );
    expect(fhirGet).not.toHaveBeenCalled();
  });
});
