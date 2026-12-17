import { AppBar, Box, Container, Divider, Toolbar, Typography, useTheme } from '@mui/material';
import { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { otherColors } from '../themes/ottehr/colors';
import ottehrLogo from '../themes/ottehr/icons/logo.png';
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
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, my: 1.25 }}>
              <img src={ottehrLogo} alt="Ottehr logo" style={{ height: 34, display: 'block' }} />
              <Divider orientation="vertical" flexItem />
              <Typography sx={{ fontSize: 16, fontWeight: 500, lineHeight: 1, color: 'primary.dark' }}>
                Medical Requests Portal
              </Typography>
            </Box>
          </Link>
          <Box sx={{ flexGrow: 1 }} />
          <UserMenu />
        </Toolbar>
      </Container>
    </AppBar>
  );
}
