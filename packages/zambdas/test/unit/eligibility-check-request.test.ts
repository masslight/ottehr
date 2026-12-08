import { CoverageEligibilityResponse } from 'fhir/r4b';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseEligibilityCheckResponsePromiseResult,
  performEligibilityCheck,
} from '../../src/patient/get-eligibility/helpers';

const PROJECT_API = 'https://project-api.zapehr.com/v1';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const coverageEligibilityResponse = { resourceType: 'CoverageEligibilityResponse', id: 'cer-response-1' };

describe('performEligibilityCheck', () => {
  const fetchMock = vi.fn(async (_request: Request) => json(coverageEligibilityResponse));

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => json(coverageEligibilityResponse));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks the project API's RCM for a check of the stored request", async () => {
    await expect(performEligibilityCheck('cer-1', PROJECT_API, 'm2m-token')).resolves.toEqual(
      coverageEligibilityResponse
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0];
    expect(request.url).toBe('https://project-api.zapehr.com/v1/rcm/eligibility-check');
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe('Bearer m2m-token');
    expect(request.headers.get('content-type')).toBe('application/json');
    expect(await request.json()).toEqual({ eligibilityRequestId: 'cer-1' });
  });

  it('rejects when the service refuses', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'payer not found', code: 4004 }, 400));

    await expect(performEligibilityCheck('cer-1', PROJECT_API, 'm2m-token')).rejects.toMatchObject({
      message: 'payer not found',
    });
  });

  // Each attempt is a transaction with the payer, so a failed check is not sent again.
  it('does not repeat a check the service failed', async () => {
    fetchMock.mockResolvedValue(json({ message: 'Service unavailable' }, 503));

    await expect(performEligibilityCheck('cer-1', PROJECT_API, 'm2m-token')).rejects.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the request the way it is told to', async () => {
    const seen: number[] = [];
    const send = async (request: Request): Promise<Response> => {
      const response = await fetch(request);
      seen.push(response.status);
      return response;
    };

    await performEligibilityCheck('cer-1', PROJECT_API, 'm2m-token', send);

    expect(seen).toEqual([200]);
  });
});

describe('parseEligibilityCheckResponsePromiseResult', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a check that failed as not checked', () => {
    const result = parseEligibilityCheckResponsePromiseResult({ status: 'rejected', reason: new Error('refused') });

    expect(result.status).toBe(InsuranceEligibilityCheckStatus.eligibilityNotChecked);
  });

  it('reports an answer that is not a CoverageEligibilityResponse as not checked', () => {
    const result = parseEligibilityCheckResponsePromiseResult({
      status: 'fulfilled',
      value: null as unknown as CoverageEligibilityResponse,
    });

    expect(result.status).toBe(InsuranceEligibilityCheckStatus.eligibilityNotChecked);
  });
});
