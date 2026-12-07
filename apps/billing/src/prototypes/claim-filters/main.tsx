import '../../index.css';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { LicenseInfo } from '@mui/x-license';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { Layout } from '../../components/Layout';
import { theme } from '../../themes/ottehr';
import ClaimFiltersPrototypePage from './ClaimFiltersPrototypePage';

// Entry point of the claim filters DESIGN PROTOTYPE, served by the dev server at
// /claim-filters-prototype.html. It mounts the prototype page inside the app's real theme and
// sidebar, with no sign-in and no backend: everything it shows is made up in mockData.ts.

const MUI_X_LICENSE_KEY = import.meta.env.VITE_APP_MUI_X_LICENSE_KEY;
if (MUI_X_LICENSE_KEY) LicenseInfo.setLicenseKey(MUI_X_LICENSE_KEY);

// The sidebar asks the backend whether invoicing is on; with nobody signed in the query never runs.
const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <MemoryRouter initialEntries={['/claims']}>
          <Layout>
            <ClaimFiltersPrototypePage />
          </Layout>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>
);
