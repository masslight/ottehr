import { CssBaseline, ThemeProvider } from '@mui/material';
import { ReactElement } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import Navbar from './components/Navbar';
import Home from './pages/Home';
import Logout from './pages/Logout';
import MyProfile from './pages/MyProfile';
import { theme } from './themes/ottehr/theme';

const WithNavbar = (): ReactElement => (
  <>
    <Navbar />
    <Outlet />
  </>
);

export default function App(): ReactElement {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <Routes>
          <Route element={<WithNavbar />}>
            <Route path="/" element={<Home />} />
            <Route path="/profile" element={<MyProfile />} />
          </Route>
          <Route path="/logout" element={<Logout />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}
