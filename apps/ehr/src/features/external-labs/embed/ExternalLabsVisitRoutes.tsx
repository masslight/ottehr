import { FC, useCallback } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ExternalLabsInlineFlow,
  ExternalLabsInlineView,
} from 'src/features/visits/in-person/components/progress-note/ExternalLabsInlineFlow';
import { OrderDetailsPage } from '../pages/OrderDetails';
import { EmbedLayout } from './EmbedLayout';
import { EMBED_EXTERNAL_LABS_URLS } from './externalLabsUrls';

const urlForView = (appointmentId: string, view: ExternalLabsInlineView): string => {
  switch (view.name) {
    case 'create':
      return EMBED_EXTERNAL_LABS_URLS.createUrl(appointmentId);
    case 'details':
      return EMBED_EXTERNAL_LABS_URLS.orderUrl(appointmentId, view.serviceRequestId);
    default:
      return EMBED_EXTERNAL_LABS_URLS.listUrl(appointmentId);
  }
};

/** Keeps the current query string, because ?encounterId picks a follow-up encounter. */
const useNavigateKeepingSearch = (): ((pathname: string) => void) => {
  const navigate = useNavigate();
  const { search } = useLocation();
  return useCallback((pathname: string) => navigate({ pathname, search }), [navigate, search]);
};

/** The list, create and details screens, with the screen shown taken from the URL so it can be linked to. */
const EmbedExternalLabs: FC<{ screen: 'list' | 'create' | 'details' }> = ({ screen }) => {
  const { id = '', serviceRequestId } = useParams();
  const navigateTo = useNavigateKeepingSearch();

  const view: ExternalLabsInlineView =
    screen === 'details' && serviceRequestId
      ? { name: 'details', serviceRequestId }
      : { name: screen === 'create' ? 'create' : 'list' };

  const onViewChange = useCallback(
    (next: ExternalLabsInlineView) => navigateTo(urlForView(id, next)),
    [id, navigateTo]
  );

  return <ExternalLabsInlineFlow view={view} onViewChange={onViewChange} />;
};

/** Reflex and PDF-attachment results, which are keyed by diagnostic report and have no inline screen. */
const EmbedDiagnosticReportResult: FC = () => {
  const { id = '' } = useParams();
  const navigateTo = useNavigateKeepingSearch();
  return <OrderDetailsPage onBack={() => navigateTo(EMBED_EXTERNAL_LABS_URLS.listUrl(id))} />;
};

const RedirectToLabList: FC = () => {
  const { id = '' } = useParams();
  const { search } = useLocation();
  return <Navigate to={{ pathname: EMBED_EXTERNAL_LABS_URLS.listUrl(id), search }} replace />;
};

/** External lab screens for one visit, under /embed/:id/. */
export const ExternalLabsVisitRoutes: FC = () => (
  <Routes>
    <Route element={<EmbedLayout />}>
      <Route index element={<RedirectToLabList />} />
      <Route path="external-labs" element={<EmbedExternalLabs screen="list" />} />
      <Route path="external-labs/create" element={<EmbedExternalLabs screen="create" />} />
      <Route path="external-labs/report/:diagnosticReportId" element={<EmbedDiagnosticReportResult />} />
      <Route path="external-labs/:serviceRequestId" element={<EmbedExternalLabs screen="details" />} />
      <Route path="*" element={<RedirectToLabList />} />
    </Route>
  </Routes>
);
