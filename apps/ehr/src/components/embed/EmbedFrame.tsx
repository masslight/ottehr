import { Box, Button, Typography } from '@mui/material';
import { FC, ReactNode } from 'react';
import { useEndEmbedSession } from 'src/hooks/useEndEmbedSession';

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

/** The page around any embed module's screens: a sign-out button and a scrolling area, no other Ottehr chrome. */
export const EmbedFrame: FC<{ children: ReactNode }> = ({ children }) => (
  <Box sx={{ height: '100vh', overflowY: 'auto', p: 3, pt: 1, boxSizing: 'border-box' }}>
    <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
      <EmbedSignOutButton />
    </Box>
    {children}
  </Box>
);

/** A plain message in place of an embed screen that can't be shown. */
export const EmbedMessage: FC<{ text: string }> = ({ text }) => (
  <Box sx={{ display: 'flex', justifyContent: 'center', pt: 8 }}>
    <Typography variant="body1" color="text.secondary">
      {text}
    </Typography>
  </Box>
);
