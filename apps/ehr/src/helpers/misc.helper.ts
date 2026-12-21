// This functionality is to ensure that sticky elements stick to the correct top when the banner is enabled
export const BANNER_HEIGHT = 60;
export const adjustTopForBannerHeight = (top: number): number => {
  return import.meta.env.VITE_APP_ENV !== 'production' ? top + BANNER_HEIGHT : top;
};

/** Height of the sticky navbar, kept up to date by Navbar (0px on pages that hide it). */
export const NAVBAR_HEIGHT_CSS_VAR = '--navbar-height';

// Keeps react-router's history state (its index and key); replacing it with {} leaves NaN indexes.
export const replaceUrlKeepingRouterState = (url: string): void => {
  window.history.replaceState(window.history.state, '', url);
};

/**
 * Moves to `url` when the router is already mounted, e.g. returning to the page that needed sign-in.
 * replaceState alone changes the address bar but not React Router, which only re-reads the URL on popstate.
 */
export const replaceUrlAndNotifyRouter = (url: string): void => {
  replaceUrlKeepingRouterState(url);
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
};

/**
 * Returns a copy of an object with empty string properties and empty object properties removed.
 */
export function cleanupProperties(object: any): any | undefined {
  const result: any = {};
  for (const propertyName in object) {
    if (Object.prototype.hasOwnProperty.call(object, propertyName)) {
      const property = object[propertyName];
      if (Array.isArray(property)) {
        if (property.length > 0) {
          result[propertyName] = property;
        }
      } else if (typeof property === 'object') {
        result[propertyName] = cleanupProperties(property);
      } else if (typeof property === 'string') {
        if (property.length > 0) {
          result[propertyName] = property;
        }
      } else if (property) {
        result[propertyName] = property;
      }
    }
  }
  if (Object.keys(result).length === 0) {
    return undefined;
  }
  return result;
}
