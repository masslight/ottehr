import { Box, CssBaseline, ThemeProvider } from '@mui/material';
import { ReactElement } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import Navbar from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import Billing from './pages/Billing';
import InvoiceDetail from './pages/InvoiceDetail';
import Invoices from './pages/Invoices';
import Logout from './pages/Logout';
import MyProfile from './pages/MyProfile';
import Organization from './pages/Organization';
import RequestDetail from './pages/RequestDetail';
import Requests from './pages/Requests';
import Services from './pages/Services';
import Users from './pages/Users';
import VisitDetail from './pages/VisitDetail';
import Visits from './pages/Visits';
import { theme } from './themes/ottehr/theme';

const Layout = (): ReactElement => (
  <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
    <Navbar />
    <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
      <Sidebar />
      <Box component="main" sx={{ flex: 1, overflow: 'auto', bgcolor: 'background.default' }}>
        <Outlet />
      </Box>
    </Box>
  </Box>
);

export default function App(): ReactElement {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Navigate to="/invoices" replace />} />
            <Route path="/invoices" element={<Invoices />} />
            <Route path="/invoices/:id" element={<InvoiceDetail />} />
            <Route path="/requests" element={<Requests />} />
            <Route path="/requests/new" element={<RequestDetail />} />
            <Route path="/requests/:id" element={<RequestDetail />} />
            <Route path="/visits" element={<Visits />} />
            <Route path="/visits/:id" element={<VisitDetail />} />
            <Route path="/organization" element={<Organization />} />
            <Route path="/users" element={<Users />} />
            <Route path="/services" element={<Services />} />
            <Route path="/billing" element={<Billing />} />
            <Route path="/profile" element={<MyProfile />} />
          </Route>
          <Route path="/logout" element={<Logout />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}
