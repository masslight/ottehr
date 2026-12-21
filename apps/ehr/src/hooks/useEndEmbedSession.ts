import { useAuth0 } from '@auth0/auth0-react';
import { useCallback } from 'react';

/** Why an embed page's session ended: the idle timeout, or the user's own sign-out. */
export type EmbedSessionEnd = 'idle' | 'signedOut';

/**
 * Set before an embed logout, which ends at the app's root URL, the only logout return URL the Oystehr
 * Application allows. On return the app shows a closing message instead of starting a new sign-in.
 * sessionStorage keeps it to this tab and survives the round trip through the Oystehr logout page.
 */
const EMBED_SESSION_END_KEY = 'ottehr-embed-session-end';

export const readEmbedSessionEnd = (): EmbedSessionEnd | null => {
  const value = sessionStorage.getItem(EMBED_SESSION_END_KEY);
  return value === 'idle' || value === 'signedOut' ? value : null;
};

export const clearEmbedSessionEnd = (): void => sessionStorage.removeItem(EMBED_SESSION_END_KEY);

/**
 * Ends the Oystehr sign-in session, not just this page's stored token. Otherwise the login server still
 * remembers the user, and the next launch in this browser signs them in again without asking.
 */
export const useEndEmbedSession = (): ((reason: EmbedSessionEnd) => void) => {
  const { logout } = useAuth0();

  return useCallback(
    (reason: EmbedSessionEnd) => {
      sessionStorage.setItem(EMBED_SESSION_END_KEY, reason);
      void logout({
        // Not federated: ending this session shouldn't also sign the user out of a single sign-on provider
        // that the embedding app may use.
        logoutParams: { returnTo: import.meta.env.VITE_APP_OYSTEHR_APPLICATION_REDIRECT_URL, federated: false },
      });
    },
    [logout]
  );
};
