import { useLocation } from 'react-router-dom';

/**
 * Embed routes show a single feature's screens with no Ottehr chrome, for opening from another EHR.
 */
export const EMBED_ROUTE_PREFIX = '/embed/';

export const isEmbedPath = (pathname: string): boolean => pathname.startsWith(EMBED_ROUTE_PREFIX);

/** The embed version of an app path, e.g. /unsolicited-results/1/match → /embed/unsolicited-results/1/match. */
export const toEmbedPath = (path: string): string => `${EMBED_ROUTE_PREFIX}${path.replace(/^\//, '')}`;

export const useIsEmbedRoute = (): boolean => isEmbedPath(useLocation().pathname);
