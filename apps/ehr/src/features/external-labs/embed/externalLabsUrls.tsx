import { createContext, FC, PropsWithChildren, useContext } from 'react';
import {
  getDrExternalLabEditUrl,
  getExternalLabOrderCreateUrl,
  getExternalLabOrderEditUrl,
  getExternalLabOrdersUrl,
} from 'src/features/visits/in-person/routing/helpers';
import { EMBED_ROUTE_PREFIX } from 'src/hooks/useIsEmbedRoute';

/** Where the external lab screens link to, so the same screens work in the chart and on embed routes. */
export interface ExternalLabsUrls {
  /** True on embed routes, where links to screens outside labs are hidden. */
  isEmbed: boolean;
  listUrl: (appointmentId: string) => string;
  createUrl: (appointmentId: string) => string;
  orderUrl: (appointmentId: string, serviceRequestId: string) => string;
  drResultUrl: (appointmentId: string, diagnosticReportId: string) => string;
}

const CHART_URLS: ExternalLabsUrls = {
  isEmbed: false,
  listUrl: getExternalLabOrdersUrl,
  createUrl: getExternalLabOrderCreateUrl,
  orderUrl: getExternalLabOrderEditUrl,
  drResultUrl: getDrExternalLabEditUrl,
};

const embedLabsBase = (appointmentId: string): string => `${EMBED_ROUTE_PREFIX}${appointmentId}/external-labs`;

export const EMBED_EXTERNAL_LABS_URLS: ExternalLabsUrls = {
  isEmbed: true,
  listUrl: embedLabsBase,
  createUrl: (appointmentId) => `${embedLabsBase(appointmentId)}/create`,
  orderUrl: (appointmentId, serviceRequestId) => `${embedLabsBase(appointmentId)}/${serviceRequestId}`,
  drResultUrl: (appointmentId, diagnosticReportId) => `${embedLabsBase(appointmentId)}/report/${diagnosticReportId}`,
};

const ExternalLabsUrlsContext = createContext<ExternalLabsUrls>(CHART_URLS);

/** The chart's URLs unless an embed route provides its own. */
export const useExternalLabsUrls = (): ExternalLabsUrls => useContext(ExternalLabsUrlsContext);

export const EmbedExternalLabsUrlsProvider: FC<PropsWithChildren> = ({ children }) => (
  <ExternalLabsUrlsContext.Provider value={EMBED_EXTERNAL_LABS_URLS}>{children}</ExternalLabsUrlsContext.Provider>
);
