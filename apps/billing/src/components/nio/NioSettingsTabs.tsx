import { TabContext, TabList, TabPanel } from '@mui/lab';
import { Tab } from '@mui/material';
import { ReactElement, useState } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { NioBillingTab } from './NioBillingTab';
import { NioPermissionsTab } from './NioPermissionsTab';
import { NioServicesTab } from './NioServicesTab';
import { NioUsersTab } from './NioUsersTab';

/** The organization's Medical Requests Portal settings. */
export function NioSettingsTabs({
  item,
  onSaved,
}: {
  item: NonInsuranceOrganizationItem;
  onSaved: () => Promise<void>;
}): ReactElement {
  const [tab, setTab] = useState('users');
  // Panels stay mounted so unsaved changes survive switching tabs.
  const panelSx = { px: 0, pt: 2 };
  return (
    <TabContext value={tab}>
      <TabList
        onChange={(_, value: string) => setTab(value)}
        aria-label="Organization settings"
        sx={{
          borderBottom: `1px solid ${otherColors.lightDivider}`,
          '& .MuiTab-root': { textTransform: 'none', fontWeight: 500, fontSize: 14 },
        }}
      >
        <Tab label="Users" value="users" />
        <Tab label="Billing" value="billing" />
        <Tab label="Services" value="services" />
        <Tab label="Permissions" value="permissions" />
      </TabList>
      <TabPanel value="users" keepMounted sx={panelSx}>
        <NioUsersTab nioId={item.id} />
      </TabPanel>
      <TabPanel value="billing" keepMounted sx={panelSx}>
        <NioBillingTab item={item} onSaved={onSaved} />
      </TabPanel>
      <TabPanel value="services" keepMounted sx={panelSx}>
        <NioServicesTab nioId={item.id} />
      </TabPanel>
      <TabPanel value="permissions" keepMounted sx={panelSx}>
        <NioPermissionsTab nioId={item.id} />
      </TabPanel>
    </TabContext>
  );
}
