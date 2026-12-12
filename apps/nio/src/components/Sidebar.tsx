import {
  Apartment as ApartmentIcon,
  CreditCard as CreditCardIcon,
  Description as DescriptionIcon,
  EventNote as EventNoteIcon,
  ExpandLess as ExpandLessIcon,
  ExpandMore as ExpandMoreIcon,
  MedicalServices as MedicalServicesIcon,
  People as PeopleIcon,
  RequestQuoteOutlined as RequestQuoteIcon,
} from '@mui/icons-material';
import { Box, Collapse, Drawer, List, ListItemButton, ListItemIcon, ListItemText } from '@mui/material';
import { FC, ReactElement, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useUnpaidInvoiceCount } from '../state/invoices.store';
import { otherColors } from '../themes/ottehr/colors';

const DRAWER_WIDTH = 220;

interface NavItem {
  label: string;
  path: string;
  icon: ReactElement;
}

interface NavSection {
  title: string;
  items: NavItem[];
  // Collapsed on load unless the current page is one of its items.
  defaultCollapsed?: boolean;
}

const navSections: NavSection[] = [
  {
    title: 'Operations',
    items: [
      { label: 'Invoices', path: '/invoices', icon: <RequestQuoteIcon sx={{ fontSize: 18 }} /> },
      { label: 'Requests', path: '/requests', icon: <DescriptionIcon sx={{ fontSize: 18 }} /> },
      { label: 'Visits', path: '/visits', icon: <EventNoteIcon sx={{ fontSize: 18 }} /> },
    ],
  },
  {
    title: 'Settings',
    defaultCollapsed: true,
    items: [
      { label: 'Organization', path: '/organization', icon: <ApartmentIcon sx={{ fontSize: 18 }} /> },
      { label: 'Users', path: '/users', icon: <PeopleIcon sx={{ fontSize: 18 }} /> },
      { label: 'Services', path: '/services', icon: <MedicalServicesIcon sx={{ fontSize: 18 }} /> },
      { label: 'Billing', path: '/billing', icon: <CreditCardIcon sx={{ fontSize: 18 }} /> },
    ],
  },
];

const isPathActive = (pathname: string, path: string): boolean =>
  pathname === path || (path !== '/' && pathname.startsWith(path));

export const Sidebar: FC = () => {
  const location = useLocation();
  const unpaidInvoiceCount = useUnpaidInvoiceCount();

  // Count badges shown next to nav items.
  const badges: Record<string, number> = { '/invoices': unpaidInvoiceCount };

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      navSections.map((section) => [
        section.title,
        !!section.defaultCollapsed && !section.items.some((item) => isPathActive(location.pathname, item.path)),
      ])
    )
  );

  const toggleSection = (title: string): void => setCollapsed((prev) => ({ ...prev, [title]: !prev[title] }));

  const renderNavItem = ({ label, path, icon }: NavItem): ReactElement => {
    const isActive = isPathActive(location.pathname, path);
    return (
      <Link key={path} to={path} style={{ display: 'contents', color: 'inherit', textDecoration: 'none' }}>
        <ListItemButton
          selected={isActive}
          sx={{
            borderRadius: 1,
            mb: '1px',
            py: 0.75,
            px: 1.25,
            '&:hover': { bgcolor: otherColors.apptHover },
            '&.Mui-selected': {
              bgcolor: otherColors.apptHover,
              color: 'primary.dark',
              '& .MuiListItemIcon-root': { color: 'primary.dark' },
            },
            '&.Mui-selected:hover': { bgcolor: otherColors.formCardBg },
          }}
        >
          <ListItemIcon sx={{ minWidth: 28, color: isActive ? 'primary.dark' : 'action.disabled' }}>
            {icon}
          </ListItemIcon>
          <ListItemText
            primary={label}
            primaryTypographyProps={{
              fontSize: 13.5,
              fontWeight: isActive ? 500 : 450,
              color: isActive ? 'primary.dark' : 'text.primary',
            }}
          />
          {(badges[path] ?? 0) > 0 && (
            <Box
              sx={{
                minWidth: 18,
                height: 18,
                px: 0.5,
                borderRadius: '9px',
                bgcolor: 'error.main',
                color: 'error.contrastText',
                display: 'grid',
                placeItems: 'center',
                fontSize: 11,
                fontWeight: 600,
                lineHeight: 1,
              }}
            >
              {badges[path]}
            </Box>
          )}
        </ListItemButton>
      </Link>
    );
  };

  return (
    <Drawer
      variant="permanent"
      sx={{
        width: DRAWER_WIDTH,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: DRAWER_WIDTH,
          boxSizing: 'border-box',
          borderRight: `1px solid ${otherColors.lightDivider}`,
          bgcolor: 'background.paper',
          position: 'relative',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
        },
      }}
    >
      <List sx={{ px: 1.25, pt: 2, flex: 1, overflow: 'auto', minHeight: 0 }}>
        {navSections.map(({ title, items }, index) => {
          const isOpen = !collapsed[title];
          const sectionId = `sidebar-section-${title.toLowerCase()}`;
          return (
            <Box key={title} component="li" sx={{ listStyle: 'none', mt: index === 0 ? 0 : 1.5 }}>
              <ListItemButton
                onClick={() => toggleSection(title)}
                aria-expanded={isOpen}
                aria-controls={sectionId}
                sx={{ borderRadius: 1, py: 0.5, px: 1.25, mb: 0.25 }}
              >
                <ListItemText
                  primary={title}
                  primaryTypographyProps={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: 'text.secondary',
                  }}
                />
                {isOpen ? (
                  <ExpandLessIcon sx={{ fontSize: 18, color: 'action.disabled' }} />
                ) : (
                  <ExpandMoreIcon sx={{ fontSize: 18, color: 'action.disabled' }} />
                )}
              </ListItemButton>
              <Collapse in={isOpen} timeout="auto" unmountOnExit>
                <List id={sectionId} disablePadding>
                  {items.map(renderNavItem)}
                </List>
              </Collapse>
            </Box>
          );
        })}
      </List>
    </Drawer>
  );
};
