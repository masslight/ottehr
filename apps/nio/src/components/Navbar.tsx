import { AppBar, Container, Toolbar, useTheme } from '@mui/material';
import { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { otherColors } from '../themes/ottehr/colors';
import logo from '../themes/ottehr/icons/logo.png';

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
          <Link to="/">
            <img
              src={logo}
              alt="Ottehr Employer Portal logo"
              style={{
                marginRight: 20,
                marginTop: 10,
                marginBottom: 10,
                width: 158,
              }}
            />
          </Link>
        </Toolbar>
      </Container>
    </AppBar>
  );
}
