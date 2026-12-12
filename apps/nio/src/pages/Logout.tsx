import { Box, Button, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { Link } from 'react-router-dom';

// Prototype stand-in: there is no auth yet, so "logging out" just lands here.
export default function Logout(): ReactElement {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        bgcolor: 'background.default',
      }}
    >
      <Typography variant="h4" color="primary.dark">
        You have been logged out
      </Typography>
      <Button variant="contained" component={Link} to="/">
        Log back in
      </Button>
    </Box>
  );
}
