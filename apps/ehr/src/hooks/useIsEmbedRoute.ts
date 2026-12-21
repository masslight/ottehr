import { useLocation } from 'react-router-dom';

/**
 * Embed routes show a single feature's screens with no Ottehr chrome, for opening from another EHR.
 */
export const EMBED_ROUTE_PREFIX = '/embed/';

export const isEmbedPath = (pathname: string): boolean => pathname.startsWith(EMBED_ROUTE_PREFIX);

export const useIsEmbedRoute = (): boolean => isEmbedPath(useLocation().pathname);
