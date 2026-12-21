import { FC } from 'react';
import { Route, Routes } from 'react-router-dom';
import { EmbedFrame, EmbedMessage } from 'src/components/embed/EmbedFrame';
import { ExternalLabsUnsolicitedRoutes } from 'src/features/external-labs/embed/ExternalLabsUnsolicitedRoutes';
import { ExternalLabsVisitRoutes } from 'src/features/external-labs/embed/ExternalLabsVisitRoutes';

export const EMBED_LINK_NOT_VALID = 'This link is not valid. Check the link and relaunch it.';

/**
 * Every /embed/ screen, for opening Ottehr from another EHR with no Ottehr chrome. Each module adds its
 * routes here, each with its own layout. Static paths rank above /:id, so a module path is never read as a visit.
 */
const EmbedRouting: FC = () => (
  <Routes>
    <Route path="unsolicited-results/*" element={<ExternalLabsUnsolicitedRoutes />} />
    <Route path=":id/*" element={<ExternalLabsVisitRoutes />} />
    <Route
      path="*"
      element={
        <EmbedFrame>
          <EmbedMessage text={EMBED_LINK_NOT_VALID} />
        </EmbedFrame>
      }
    />
  </Routes>
);

export default EmbedRouting;
