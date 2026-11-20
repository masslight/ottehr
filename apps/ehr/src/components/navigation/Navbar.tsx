import { otherColors } from '@ehrTheme/colors';
import { logo } from '@ehrTheme/icons';
import { TabList } from '@mui/lab';
import { AppBar, Box, Container, Stack, Tab, Toolbar, useMediaQuery, useTheme } from '@mui/material';
import { ReactElement, SyntheticEvent, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { adjustTopForBannerHeight, NAVBAR_HEIGHT_CSS_VAR } from 'src/helpers/misc.helper';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { RoleType } from 'utils/lib/types/api/user.types';
import { FEATURE_FLAGS } from '../../constants/feature-flags';
import { useHasUnreadSupportChatsQuery } from '../../features/support-chat/support-chat.queries';
import useEvolveUser from '../../hooks/useEvolveUser';
import { AppTab, useNavStore } from '../../state/nav.store';
import MobileMenu from './MobileMenu';
import { UserMenu } from './UserMenu';

const { VITE_APP_ORGANIZATION_NAME_SHORT: ORGANIZATION_NAME_SHORT } = import.meta.env;
if (ORGANIZATION_NAME_SHORT == null) {
  throw new Error('Could not load env variable');
}

export type NavbarItems = {
  [key in AppTab]?: { urls: string[] };
};

// Schedule sits right after Tracking Board for everyone who sees the Tracking Board.
const scheduleNavbarItem: NavbarItems = FEATURE_FLAGS.PROVIDER_SCHEDULE_ENABLED
  ? { Schedule: { urls: ['/schedule'] } }
  : {};

const administratorNavbarItems: NavbarItems = {
  'Tracking Board': { urls: ['/visits', '/visit'] },
  ...scheduleNavbarItem,
  Patients: { urls: ['/patients', '/patient'] },
  Admin: { urls: ['/admin'] },
  Reports: { urls: ['/reports'] },
};

const managerNavbarItems: NavbarItems = {
  'Tracking Board': { urls: ['/visits', '/visit'] },
  ...scheduleNavbarItem,
  Patients: { urls: ['/patients', '/patient'] },
  Admin: { urls: ['/admin'] },
  Tasks: { urls: ['/tasks', '/inbound-fax'] },
  Reports: { urls: ['/reports'] },
};

const staffNavbarItems: NavbarItems = {
  'Tracking Board': { urls: ['/visits', '/visit'] },
  ...scheduleNavbarItem,
  Patients: { urls: ['/patients', '/patient'] },
  Admin: { urls: ['/admin'] },
  Tasks: { urls: ['/tasks', '/inbound-fax'] },
  Reports: { urls: ['/reports'] },
};

const providerNavbarItems: NavbarItems = {
  'Tracking Board': { urls: ['/visits', '/visit'] },
  ...scheduleNavbarItem,
  Patients: { urls: ['/patients', '/patient'] },
  Admin: { urls: ['/admin'] },
  Tasks: { urls: ['/tasks', '/inbound-fax'] },
  Reports: { urls: ['/reports'] },
};

const customerSupportNavbarItems: NavbarItems = {
  'Tracking Board': { urls: ['/visits', '/visit'] },
  ...scheduleNavbarItem,
  Patients: { urls: ['/patients', '/patient'] },
  Admin: { urls: ['/admin'] },
  Reports: { urls: ['/reports'] },
};

const hideNavbarPathPatterns = [
  /^\/telemed\/appointments\/(?!.*\/visit-details$)/,
  /^\/visit\/[^/]+$/,
  /^\/patient\/[^/]+\/(info|docs|action-logs)$/,
];

export default function Navbar(): ReactElement | null {
  const location = useLocation();
  const currentTab = useNavStore((state) => state.currentTab);
  const user = useEvolveUser();
  const theme = useTheme();

  const navbarItems: NavbarItems = useMemo(() => {
    let navItems = {};

    if (user) {
      if (user.hasRole([RoleType.Administrator])) {
        navItems = { ...navItems, ...administratorNavbarItems };
      }
      if (user.hasRole([RoleType.Manager])) {
        navItems = { ...navItems, ...managerNavbarItems };
      }
      if (user.hasRole([RoleType.Staff])) {
        navItems = { ...navItems, ...staffNavbarItems };
      }
      // Clinicians get the same navigation as Providers; the NPI-gated actions within those pages are
      // disabled separately based on NPI presence.
      if (user.hasRole([RoleType.Provider, RoleType.Clinician])) {
        navItems = { ...navItems, ...providerNavbarItems };
      }
      if (user.hasRole([RoleType.CustomerSupport])) {
        navItems = { ...navItems, ...customerSupportNavbarItems };
      }
    }
    return navItems;
  }, [user]);

  const hasUnreadSupportChats = useHasUnreadSupportChatsQuery(
    FEATURE_FLAGS.SUPPORT_CHAT_ENABLED && Boolean(navbarItems.Tasks)
  );

  // on page load set the tab to the opened page
  const currentUrl = '/' + location.pathname.substring(1).split('/')[0];

  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  useEffect(() => {
    if (!currentTab) {
      useNavStore.setState({ currentTab: 'Tracking Board' });
    }

    (Object.keys(navbarItems) as AppTab[]).forEach((navbarItem) => {
      if (navbarItems[navbarItem]!.urls.includes(currentUrl)) {
        useNavStore.setState({ currentTab: navbarItem });
      }
    });
  }, [currentTab, currentUrl, location.pathname, navbarItems]);

  const isHidden = hideNavbarPathPatterns.some((pattern) => pattern.test(location.pathname));
  const appBarRef = useRef<HTMLElement>(null);

  // Lets sticky page headers (e.g. the patient header) sit right below the navbar.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const appBar = appBarRef.current;
    const setHeight = (height: number): void => root.style.setProperty(NAVBAR_HEIGHT_CSS_VAR, `${height}px`);
    if (isHidden || !appBar) {
      setHeight(0);
      return;
    }
    setHeight(appBar.offsetHeight);
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => setHeight(appBar.offsetHeight));
    observer?.observe(appBar);
    return () => {
      observer?.disconnect();
      setHeight(0);
    };
  }, [isHidden]);

  if (isHidden) {
    return null;
  }

  return (
    <AppBar
      ref={appBarRef}
      position="sticky"
      color="transparent"
      sx={{
        boxShadow: 'none',
        borderBottom: `1px solid ${otherColors.lightDivider}`,
        backgroundColor: theme.palette.background.paper,
        top: adjustTopForBannerHeight(0),
      }}
    >
      <Container maxWidth="xl">
        <Toolbar disableGutters variant="dense">
          <Link to="/">
            <img
              src={logo}
              alt={`${BRANDING_CONFIG.projectName} logo`}
              style={{
                marginRight: 20,
                marginTop: 10,
                width: 158,
              }}
            />
          </Link>
          {isMobile ? (
            <MobileMenu navbarItems={navbarItems}></MobileMenu>
          ) : (
            <TabList
              onChange={(_: SyntheticEvent, value: string) => {
                useNavStore.setState({ currentTab: value });
              }}
              sx={{
                mt: 2.5,
                minHeight: 60,
                flexGrow: 1,
              }}
            >
              {currentTab &&
                (Object.keys(navbarItems) as AppTab[]).map((navbarItem, index) => (
                  <Tab
                    key={navbarItem}
                    label={
                      navbarItem === 'Tasks' && hasUnreadSupportChats ? (
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <span>{navbarItem}</span>
                          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main' }} />
                        </Stack>
                      ) : (
                        navbarItem
                      )
                    }
                    value={navbarItem}
                    id={`navbar-tab-${index}`}
                    aria-controls={`hello-${index}`} // `tabpanel-${index}`
                    component={Link}
                    to={navbarItems[navbarItem]!.urls?.[0]}
                    sx={{
                      fontSize: 16,
                      fontWeight: 500,
                      textTransform: 'capitalize',
                    }}
                  />
                ))}
            </TabList>
          )}

          {/* <IconButton color="primary" sx={{ mr: 2 }}>
            <Settings />
          </IconButton> */}
          <UserMenu />
        </Toolbar>
      </Container>
    </AppBar>
  );
}
