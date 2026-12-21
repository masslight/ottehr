import { FC } from 'react';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { EmbedFrame, EmbedMessage } from 'src/components/embed/EmbedFrame';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { UnsolicitedResultsInbox } from '../pages/UnsolicitedResultsInbox';
import { UnsolicitedResultsMatch } from '../pages/UnsolicitedResultsMatch';
import { UnsolicitedResultsReview } from '../pages/UnsolicitedResultsReview';
import { EMBED_MESSAGES } from './EmbedLayout';
import { EMBED_EXTERNAL_LABS_URLS, EmbedExternalLabsUrlsProvider } from './externalLabsUrls';

/**
 * Results that arrive with no matching order, for builders whose users have no Ottehr Tasks page.
 * Gated by lab orders only: the inbox flag gates just the full Ottehr inbox page.
 */
const EmbedUnsolicitedLayout: FC = () => (
  <EmbedFrame>
    {FEATURE_FLAGS.LAB_ORDERS_ENABLED ? (
      <EmbedExternalLabsUrlsProvider>
        <Outlet />
      </EmbedExternalLabsUrlsProvider>
    ) : (
      <EmbedMessage text={EMBED_MESSAGES.labsDisabled} />
    )}
  </EmbedFrame>
);

/** The unsolicited results inbox, match and review screens, under /embed/unsolicited-results/. */
export const ExternalLabsUnsolicitedRoutes: FC = () => (
  <Routes>
    <Route element={<EmbedUnsolicitedLayout />}>
      <Route index element={<UnsolicitedResultsInbox />} />
      <Route path=":diagnosticReportId/match" element={<UnsolicitedResultsMatch />} />
      <Route path=":diagnosticReportId/review" element={<UnsolicitedResultsReview />} />
      <Route path="*" element={<Navigate to={EMBED_EXTERNAL_LABS_URLS.unsolicitedInboxUrl ?? '/'} replace />} />
    </Route>
  </Routes>
);
