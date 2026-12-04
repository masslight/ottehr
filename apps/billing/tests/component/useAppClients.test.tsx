import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useApiClients } from '../../src/hooks/useAppClients';

const getAccessTokenSilently = vi.hoisted(() => vi.fn());

vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({ getAccessTokenSilently }) }));
vi.mock('../../src/hooks/useAuthToken', () => ({ useAuthToken: () => 'startup-token' }));

describe('useApiClients', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the token Auth0 holds when the request is made', async () => {
    const fetchMock = vi.fn(async (_request: Request) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    getAccessTokenSilently.mockResolvedValue('renewed-token');
    const { result } = renderHook(() => useApiClients());

    await result.current.oystehrZambda!.zambda.execute({ id: 'get-billing-claim-detail' });

    expect(fetchMock.mock.calls[0][0].headers.get('Authorization')).toBe('Bearer renewed-token');
  });
});
