import { Box, Button, Typography } from '@mui/material';
import { FC, ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import { InlineFlowProvider } from 'src/components/InlineFlow';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { Loader } from 'src/features/visits/shared/components/Loader';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { useEndEmbedSession } from 'src/hooks/useEndEmbedSession';
import { EmbedExternalLabsUrlsProvider } from './externalLabsUrls';

export const EMBED_MESSAGES = {
  labsDisabled: 'Lab ordering is not enabled in this deployment.',
  appointmentNotFound: 'This visit could not be loaded. Check the appointment id in the link.',
  encounterNotFound: 'This visit has no encounter, so its labs cannot be shown.',
} as const;

const EmbedMessage: FC<{ text: string }> = ({ text }) => (
  <Box sx={{ display: 'flex', justifyContent: 'center', pt: 8 }}>
    <Typography variant="body1" color="text.secondary">
      {text}
    </Typography>
  </Box>
);

export const EMBED_SIGN_OUT_LABEL = 'Sign out of Ottehr';

/** The only Ottehr control on embed routes: the Navbar and its sign-out are hidden there. */
const EmbedSignOutButton: FC = () => {
  const endEmbedSession = useEndEmbedSession();
  return (
    <Button size="small" onClick={() => endEmbedSession('signedOut')} sx={{ textTransform: 'none' }}>
      {EMBED_SIGN_OUT_LABEL}
    </Button>
  );
};

const EmbedFrame: FC<{ children: ReactNode }> = ({ children }) => (
  <Box sx={{ height: '100vh', overflowY: 'auto', p: 3, pt: 1, boxSizing: 'border-box' }}>
    <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
      <EmbedSignOutButton />
    </Box>
    {children}
  </Box>
);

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
