import { AppBar, Box, Container, Toolbar, Typography, useTheme } from '@mui/material';
import { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { otherColors } from '../themes/ottehr/colors';
import ottehrLogo from '../themes/ottehr/icons/logo.png';
import randomDocsLogo from '../themes/ottehr/icons/random-docs-logo.png';
import { UserMenu } from './UserMenu';

export default function Navbar(): ReactElement {
  const theme = useTheme();

  return (
    <AppBar
      position="sticky"
      color="transparent"
      sx={{
        boxShadow: 'none',
        borderBottom: `1px solid ${otherColors.lightDivider}`,
        backgroundColor: theme.palette.background.paper,
      }}
    >
      <Container maxWidth="xl">
        <Toolbar disableGutters variant="dense">
          <Link to="/" style={{ textDecoration: 'none' }}>
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                mr: 2.5,
                my: 1,
                width: 260,
              }}
            >
              <img src={randomDocsLogo} alt="Random Docs logo" style={{ width: '100%', display: 'block' }} />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
                <Typography sx={{ fontSize: 13, lineHeight: 1, color: 'text.secondary' }}>powered by</Typography>
                <img src={ottehrLogo} alt="Ottehr logo" style={{ height: 19, display: 'block' }} />
              </Box>
            </Box>
          </Link>
          <Box sx={{ flexGrow: 1 }} />
          <UserMenu />
        </Toolbar>
      </Container>
    </AppBar>
  );
}
