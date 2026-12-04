import { useAuth0 } from '@auth0/auth0-react';
import Oystehr from '@oystehr/sdk';
import { useEffect } from 'react';
import { getSelectors } from 'utils/lib/store';
import { create } from 'zustand';
import { useAuthToken } from './useAuthToken';

interface ApiClientsState {
  oystehrZambda?: Oystehr;
}

const useApiClientsStore = create<ApiClientsState>()(() => ({
  oystehrZambda: undefined,
}));

const LOGIN_NEEDED_ERRORS = ['login_required', 'consent_required', 'interaction_required'];

export function useApiClients(): ApiClientsState {
  const token = useAuthToken();
  const { getAccessTokenSilently, loginWithRedirect } = useAuth0();
  const { oystehrZambda } = getSelectors(useApiClientsStore, ['oystehrZambda']);

  useEffect(() => {
    if (!token) return;
    if (!oystehrZambda || oystehrZambda.config.accessToken !== token) {
      const config: ConstructorParameters<typeof Oystehr>[0] = {
        accessToken: token,
        projectApiUrl: import.meta.env.VITE_APP_PROJECT_API_ZAMBDA_URL,
        projectId: import.meta.env.VITE_APP_PROJECT_ID,
        retry: { retries: 0 },
        fetch: async (request: Request): Promise<Response> => {
          const currentToken = await getAccessTokenSilently().catch(async (error) => {
            if (LOGIN_NEEDED_ERRORS.includes(error?.error)) await loginWithRedirect();
            throw error;
          });
          const headers = new Headers(request.headers);
          headers.set('Authorization', `Bearer ${currentToken}`);
          return fetch(new Request(request, { headers }));
        },
      };
      if (import.meta.env.VITE_APP_IS_LOCAL === 'true') {
        config.services = {
          zambdaApiUrl: import.meta.env.VITE_APP_PROJECT_API_ZAMBDA_URL,
        };
      }
      useApiClientsStore.setState({ oystehrZambda: new Oystehr(config) });
    }
  }, [getAccessTokenSilently, loginWithRedirect, oystehrZambda, token]);

  return { oystehrZambda };
}
