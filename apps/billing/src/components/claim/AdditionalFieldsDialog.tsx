import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { ReactElement, useState } from 'react';
import { PriorAuthorizationNumberField } from '../PriorAuthorizationNumberField';

export interface ServiceLineAdditionalFields {
  priorAuthorizationNumber: string;
}

export const hasAdditionalFields = (fields: Partial<ServiceLineAdditionalFields>): boolean =>
  !!fields.priorAuthorizationNumber;

export const showsAdditionalFields = (claimType: string, fields: Partial<ServiceLineAdditionalFields>): boolean =>
  claimType === 'professional' || hasAdditionalFields(fields);

interface AdditionalFieldsDialogProps {
  value: ServiceLineAdditionalFields;
  onSave: (fields: ServiceLineAdditionalFields) => void;
  onClose: () => void;
  saving?: boolean;
}

export function AdditionalFieldsDialog({
  value,
  onSave,
  onClose,
  saving = false,
}: AdditionalFieldsDialogProps): ReactElement {
  const [priorAuthorizationNumber, setPriorAuthorizationNumber] = useState(value.priorAuthorizationNumber);

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Additional Fields</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <PriorAuthorizationNumberField
            value={priorAuthorizationNumber}
            onChange={setPriorAuthorizationNumber}
            autoFocus
          />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button size="small" variant="contained" disabled={saving} onClick={() => onSave({ priorAuthorizationNumber })}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
