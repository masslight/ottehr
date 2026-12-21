import { FC } from 'react';
import { Outlet } from 'react-router-dom';
import { EmbedFrame, EmbedMessage } from 'src/components/embed/EmbedFrame';
import { InlineFlowProvider } from 'src/components/InlineFlow';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { Loader } from 'src/features/visits/shared/components/Loader';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { EmbedExternalLabsUrlsProvider } from './externalLabsUrls';

export const EMBED_MESSAGES = {
  labsDisabled: 'Lab ordering is not enabled in this deployment.',
  appointmentNotFound: 'This visit could not be loaded. Check the appointment id in the link.',
  encounterNotFound: 'This visit has no encounter, so its labs cannot be shown.',
} as const;

/** Waits for the visit in the URL, because the lab screens render nothing until its encounter loads. */
const EmbedVisitGate: FC = () => {
  const { appointment, encounter, isAppointmentLoading, appointmentError } = useAppointmentData();

  if (isAppointmentLoading) return <Loader />;
  if (appointmentError || !appointment?.id) return <EmbedMessage text={EMBED_MESSAGES.appointmentNotFound} />;
  if (!encounter?.id) return <EmbedMessage text={EMBED_MESSAGES.encounterNotFound} />;

  return (
    <InlineFlowProvider>
      <EmbedExternalLabsUrlsProvider>
        <Outlet />
      </EmbedExternalLabsUrlsProvider>
    </InlineFlowProvider>
  );
};

/** The external lab screens for one visit, with no Ottehr chrome around them. */
export const EmbedLayout: FC = () => (
  <EmbedFrame>
    {FEATURE_FLAGS.LAB_ORDERS_ENABLED ? <EmbedVisitGate /> : <EmbedMessage text={EMBED_MESSAGES.labsDisabled} />}
  </EmbedFrame>
);
