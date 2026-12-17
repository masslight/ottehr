import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { ReactElement, useEffect, useState } from 'react';
import {
  AdditionalFieldValues,
  filledAdditionalFields,
  SERVICE_LINE_ADDITIONAL_FIELDS,
  trimAdditionalFields,
} from './additionalFields';
import { AdditionalFieldsInputs } from './AdditionalFieldsInputs';

interface AdditionalFieldsDialogProps {
  open: boolean;
  value: AdditionalFieldValues | null;
  onSave: (fields: AdditionalFieldValues) => void;
  onClose: () => void;
}

/** Small dialog for a service line's less common fields. Saving a field empty removes it. */
export function AdditionalFieldsDialog({ open, value, onSave, onClose }: AdditionalFieldsDialogProps): ReactElement {
  const [fields, setFields] = useState<AdditionalFieldValues>({});

  useEffect(() => {
    if (open) setFields(value ?? {});
  }, [open, value]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Additional Fields</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <AdditionalFieldsInputs
            definitions={SERVICE_LINE_ADDITIONAL_FIELDS}
            value={fields}
            onChange={setFields}
            autoFocus
          />
        </Box>
      </DialogContent>
      <DialogActions>
        {value && filledAdditionalFields(value).length > 0 && (
          <Button size="small" color="error" onClick={() => onSave({})} sx={{ mr: 'auto' }}>
            Remove
          </Button>
        )}
        <Button size="small" onClick={onClose}>
          Cancel
        </Button>
        <Button size="small" variant="contained" onClick={() => onSave(trimAdditionalFields(fields))}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
