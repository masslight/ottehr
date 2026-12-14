import { APIGatewayProxyResult } from 'aws-lambda';
import { Location, Schedule } from 'fhir/r4b';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { ZambdaInput } from '../../../../shared/types/common';
import { index } from '../index';

vi.mock('../../../../shared/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../shared/auth')>()),
  checkOrCreateM2MClientToken: vi.fn(),
}));

vi.mock('../../../../shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../shared/helpers')>()),
  createClinicalOystehrClient: vi.fn(),
}));

vi.mock('utils/lib/fhir/getAllFhirSearchPages', () => ({ getAllFhirSearchPages: vi.fn() }));

const LOCATION_ID = '11111111-1111-4111-8111-111111111111';
const SCHEDULE_EXT = { url: SCHEDULE_EXTENSION_URL, valueString: '{"schedule":{}}' };

const location: Location = {
  resourceType: 'Location',
  id: LOCATION_ID,
  meta: { versionId: 'loc-v1' },
  extension: [{ url: TIMEZONE_EXTENSION_URL, valueString: 'America/New_York' }],
};

const makeSchedule = (id: string, timezone: string): Schedule => ({
  resourceType: 'Schedule',
  id,
  meta: { versionId: `${id}-v1` },
  actor: [{ reference: `Location/${LOCATION_ID}` }],
  extension: [SCHEDULE_EXT, { url: TIMEZONE_EXTENSION_URL, valueString: timezone }],
});

const mockGet = vi.fn();
const mockUpdate = vi.fn();
const mockTransaction = vi.fn();

const invoke = async (body: Record<string, unknown>): Promise<APIGatewayProxyResult> =>
  (await (index as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>)({
    body: JSON.stringify({ locationId: LOCATION_ID, ...body }),
    headers: {},
    secrets: { ENVIRONMENT: 'local', PROJECT_API: 'https://project-api.zapehr.com/v1', PROJECT_ID: 'test-project' },
  } as unknown as ZambdaInput))!;

describe('update-location timezone sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClinicalOystehrClient).mockReturnValue({
      fhir: { get: mockGet, update: mockUpdate, transaction: mockTransaction },
    } as any);
    mockGet.mockResolvedValue(location);
    mockUpdate.mockImplementation(async (resource: Location) => resource);
  });

  it('writes the Location and every out-of-sync Schedule in one version-locked transaction', async () => {
    const stale = makeSchedule('s-stale', 'America/New_York');
    const inSync = makeSchedule('s-in-sync', 'America/Denver');
    vi.mocked(getAllFhirSearchPages).mockResolvedValue([stale, inSync]);
    mockTransaction.mockImplementation(async ({ requests }) => ({
      entry: requests.map((request: { resource: unknown }) => ({ resource: request.resource })),
    }));

    const result = await invoke({ timezone: 'America/Denver' });

    expect(result.statusCode).toBe(200);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    const { requests } = mockTransaction.mock.calls[0][0];
    // The in-sync schedule is left alone; only the stale one is written.
    expect(requests.map((r: { url: string }) => r.url)).toEqual([`/Location/${LOCATION_ID}`, '/Schedule/s-stale']);
    expect(requests[0].ifMatch).toBe('W/"loc-v1"');
    expect(requests[1].ifMatch).toBe('W/"s-stale-v1"');
    // The schedule keeps its hours extension and ends up with exactly one, updated, timezone.
    expect(requests[1].resource.extension).toEqual([
      SCHEDULE_EXT,
      { url: TIMEZONE_EXTENSION_URL, valueString: 'America/Denver' },
    ]);
    expect(JSON.parse(result.body).id).toBe(LOCATION_ID);
  });

  it('uses a version-locked plain update when no Schedule needs syncing', async () => {
    vi.mocked(getAllFhirSearchPages).mockResolvedValue([makeSchedule('s-in-sync', 'America/Denver')]);

    const result = await invoke({ timezone: 'America/Denver' });

    expect(result.statusCode).toBe(200);
    expect(mockTransaction).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: LOCATION_ID }), {
      optimisticLockingVersionId: 'loc-v1',
    });
  });

  it('does not look up Schedules when timezone is not sent', async () => {
    const result = await invoke({ name: 'Renamed' });

    expect(result.statusCode).toBe(200);
    expect(getAllFhirSearchPages).not.toHaveBeenCalled();
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('turns a version conflict into an INVALID_INPUT error and writes nothing else', async () => {
    vi.mocked(getAllFhirSearchPages).mockResolvedValue([makeSchedule('s-stale', 'America/New_York')]);
    mockTransaction.mockRejectedValue({ code: 412, message: 'Precondition Failed' });

    const result = await invoke({ timezone: 'America/Denver' });

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it.each(['', 'not-a-timezone'])('rejects timezone %j before any FHIR call', async (timezone) => {
    const result = await invoke({ timezone });

    expect(result.statusCode).toBe(400);
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockTransaction).not.toHaveBeenCalled();
  });
});
