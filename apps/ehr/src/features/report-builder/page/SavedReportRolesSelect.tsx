import { Checkbox, FormControl, InputLabel, ListItemText, MenuItem, Select } from '@mui/material';
import { ReactElement } from 'react';
import { AD_HOC_REPORT_VIEW_ROLES, SAVED_AD_HOC_REPORT_ROLES } from 'utils/lib/types/api/adhoc-report-access';
import { getRoleLabel, getRoleLabels, RoleType } from 'utils/lib/types/api/user.types';

interface SavedReportRolesSelectProps {
  value: RoleType[];
  onChange: (roles: RoleType[]) => void;
}

export function SavedReportRolesSelect({ value, onChange }: SavedReportRolesSelectProps): ReactElement {
  return (
    <FormControl fullWidth size="small" sx={{ mt: 2 }}>
      <InputLabel id="saved-report-roles-label">Who can access</InputLabel>
      <Select
        labelId="saved-report-roles-label"
        label="Who can access"
        multiple
        value={value}
        onChange={(event) => onChange(event.target.value as RoleType[])}
        renderValue={getRoleLabels}
      >
        {SAVED_AD_HOC_REPORT_ROLES.map((role) => (
          <MenuItem key={role} value={role} disabled={AD_HOC_REPORT_VIEW_ROLES.includes(role)}>
            <Checkbox checked={value.includes(role)} />
            <ListItemText primary={getRoleLabel(role)} />
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}
