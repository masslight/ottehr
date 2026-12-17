import { Express, RequestHandler } from 'express';
import { EXAMPLE_REQUEST_TAG_SYSTEM } from 'utils/lib/types/data/billing/example-requests';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAppointment = vi.hoisted(() => vi.fn());
vi.mock('../../src/local-server/utils', () => ({ secrets: {} }));
vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token: async () => 'm2m' }));
vi.mock('../../src/patient/appointment/create-appointment/index', () => ({ index: createAppointment }));

import { registerExampleRequestRoutes } from '../../src/local-server/exampleRequests';

const SLOT_ID = '3f0c1c52-7b1e-4c9e-8a53-0f0f0f0f0f0f';
const handlers: Record<string, RequestHandler> = {};
const register = (path: string, handler: RequestHandler): void => {
  handlers[path.split('/').pop()!] = handler;
};
registerExampleRequestRoutes({ get: register, post: register } as unknown as Express, '/requests');

const post = async (path: string, body: object): Promise<{ status: number; output: any }> => {
  const [requestId, action] = path.split('/');
  const result = { status: 200, output: undefined as any };
  const res = {
    status: (status: number) => {
      result.status = status;
      return res;
    },
    send: (output: unknown) => {
      result.output = output;
    },
  };
  await handlers[action]({ params: { requestId }, body: JSON.stringify(body) } as any, res as any, vi.fn());
  return result;
};

describe('example request routes', () => {
  beforeEach(() => {
    createAppointment.mockReset();
    createAppointment.mockResolvedValue({ statusCode: 200, body: JSON.stringify({ appointmentId: 'appt-1' }) });
  });

  it('tells nothing about the patient until the birthday matches', async () => {
    const wrong = await post('req-1012/verify', { dateOfBirth: '1990-01-01' });
    expect(wrong.status).toBe(403);
    expect(JSON.stringify(wrong.output)).not.toContain('Tess');

    const right = await post('req-1012/verify', { dateOfBirth: '1993-02-18' });
    expect(right.output).toMatchObject({ firstName: 'Tess', phoneLastDigits: '0131' });
  });

  it('does not book without the birthday', async () => {
    expect((await post('req-1012/book', { slotId: SLOT_ID })).status).toBe(403);
    expect((await post('req-1012/book', { slotId: SLOT_ID, dateOfBirth: '1990-01-01' })).status).toBe(403);
    expect(createAppointment).not.toHaveBeenCalled();
  });

  it('books the visit for the patient of the request and tags it with the request', async () => {
    const { output } = await post('req-1012/book', { slotId: SLOT_ID, dateOfBirth: '1993-02-18' });
    expect(output).toEqual({ appointmentId: 'appt-1' });
    expect(JSON.parse(createAppointment.mock.calls[0][0].body)).toMatchObject({
      slotId: SLOT_ID,
      patient: { lastName: 'Hollings', reasonForVisit: 'Physical' },
      appointmentMetadata: { tag: [{ system: EXAMPLE_REQUEST_TAG_SYSTEM, code: 'req-1012' }] },
    });
  });

  it('reports a failed booking', async () => {
    createAppointment.mockResolvedValue({ statusCode: 400, body: JSON.stringify({ message: 'taken' }) });
    expect((await post('req-1012/book', { slotId: SLOT_ID, dateOfBirth: '1993-02-18' })).status).toBe(500);
  });
});
