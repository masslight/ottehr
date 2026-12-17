import { Box, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { PERMISSION_DENIED_COLOR, PERMISSION_GRANTED_COLOR, PERMISSION_ICONS } from '../constants/permissionIcons';
import { OrgUserPermissions, PERMISSION_LABELS, PermissionKey } from '../state/users.store';

// Read-only list of every permission, with the ones not granted greyed out.
export const PermissionList = ({ permissions }: { permissions: OrgUserPermissions }): ReactElement => (
  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
    {(Object.keys(PERMISSION_LABELS) as PermissionKey[]).map((key) => {
      const Icon = PERMISSION_ICONS[key];
      const granted = permissions[key];
      return (
        <Box key={key} sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Icon sx={{ marginRight: 0.75, color: granted ? PERMISSION_GRANTED_COLOR : PERMISSION_DENIED_COLOR }} />
          <Typography sx={granted ? {} : { color: '#78909C' }}>{PERMISSION_LABELS[key]}</Typography>
        </Box>
      );
    })}
  </Box>
);
