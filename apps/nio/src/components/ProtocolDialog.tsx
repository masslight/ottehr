import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  FormGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FC, useEffect, useState } from 'react';
import {
  ChargeMasterService,
  formatServiceAmount,
  NON_INSURANCE_CHARGE_MASTER,
  Protocol,
  useServicesStore,
} from '../state/services.store';

/** Add a new protocol (no `protocol` prop) or edit an existing one (`protocol` set). */
export const ProtocolDialog: FC<{
  open: boolean;
  protocol?: Protocol;
  onClose: () => void;
  onSubmit: (protocol: Omit<Protocol, 'id'>) => void;
}> = ({ open, protocol, onClose, onSubmit }) => {
  const enabledServiceIds = useServicesStore((state) => state.enabledServiceIds);
  const [name, setName] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setName(protocol?.name ?? '');
      setServiceIds(protocol?.serviceIds ?? []);
    }
  }, [open, protocol]);

  // The org's available services; keeps any already-selected service visible even if since disabled.
  const availableServices: ChargeMasterService[] = NON_INSURANCE_CHARGE_MASTER.filter(
    (service) => enabledServiceIds[service.id] || serviceIds.includes(service.id)
  );

  const toggleService = (id: string) => (): void =>
    setServiceIds((prev) => (prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id]));

  const canSubmit = name.trim() !== '' && serviceIds.length > 0;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle color="primary.dark" variant="h4">
        {protocol ? 'Edit Protocol' : 'Add Protocol'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="Protocol Name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            fullWidth
            autoFocus={!protocol}
          />
          <Divider />
          <Typography variant="h5" color="primary.dark">
            Services
          </Typography>
          <FormGroup>
            {availableServices.map((service) => (
              <FormControlLabel
                key={service.id}
                control={<Checkbox checked={serviceIds.includes(service.id)} onChange={toggleService(service.id)} />}
                label={`${service.description} (${formatServiceAmount(service.amount)})`}
              />
            ))}
          </FormGroup>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canSubmit} onClick={() => (onSubmit({ name, serviceIds }), onClose())}>
          {protocol ? 'Save Changes' : 'Add Protocol'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
