import {
  Box,
  capitalize,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { adjustMedicationInventory } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { useApiClients } from 'src/hooks/useAppClients';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import {
  INVENTORY_ADJUSTMENT_REASONS,
  INVENTORY_ENTRY_REASON_LABELS,
  InventoryAdjustmentReason,
  InventoryDrugRow,
  InventoryLotRow,
} from 'utils/lib/types/api/config/in-house-medications';
import { formatQuantity, unitLabel } from './inventory.helpers';

interface AdjustStockDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  drug: InventoryDrugRow;
  lot: InventoryLotRow;
  locationName: string;
}

export default function AdjustStockDialog({
  open,
  onClose,
  onSaved,
  drug,
  lot,
  locationName,
}: AdjustStockDialogProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [direction, setDirection] = useState<'remove' | 'add'>('remove');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState<InventoryAdjustmentReason | ''>('');
  const [note, setNote] = useState('');
  // Errors show only once Save has been tried.
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);

  const isRemove = direction === 'remove';
  const count = Number(quantity);
  const units = capitalize(unitLabel(lot.unit, count > 0 ? count : 2));
  const actionLabel = isRemove ? 'Remove' : 'Add';
  const submitLabel = count > 0 ? `${actionLabel} ${count} ${units}` : `${actionLabel} ${units}`;

  const quantityError =
    attempted && !(Number.isInteger(count) && count >= 1) ? 'Enter a whole number of 1 or more' : undefined;
  const reasonError = attempted && isRemove && !reason ? 'Select a reason' : undefined;
  const noteMissing = isRemove && reason === 'other' && !note.trim();
  const noteError = attempted && noteMissing ? 'Say what the adjustment is for' : undefined;

  const save = async (): Promise<void> => {
    if (!oystehrZambda || saving) return;
    setAttempted(true);
    if (!(Number.isInteger(count) && count >= 1) || (isRemove && !reason) || noteMissing) return;
    setSaving(true);
    try {
      await adjustMedicationInventory(oystehrZambda, {
        action: 'adjust',
        lotId: lot.id,
        direction,
        quantity: count,
        ...(isRemove && reason
          ? {
              reason,
              note: note.trim() || undefined,
            }
          : {}),
      });
      enqueueSnackbar(`${isRemove ? 'Removed' : 'Added'} ${formatQuantity(count, lot.unit)} of ${drug.name}`, {
        variant: 'success',
      });
      onSaved();
      onClose();
    } catch (error) {
      console.error('Error adjusting stock', error);
      enqueueSnackbar(getApiError({ error, defaultError: 'Failed to adjust stock' }), { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppDialog
      variant="form"
      size="s"
      open={open}
      onClose={onClose}
      title="Adjust stock"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      primary={{ label: submitLabel, loading: saving }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {drug.name} · Lot {lot.lotNumber} · {locationName} · {formatQuantity(lot.onHand, lot.unit)} on hand
        </Typography>
        <FormControl>
          <FormLabel id="adjust-direction-label">Direction</FormLabel>
          <RadioGroup
            row
            aria-labelledby="adjust-direction-label"
            value={direction}
            onChange={(e) => setDirection(e.target.value as 'remove' | 'add')}
          >
            <FormControlLabel value="remove" control={<Radio size="small" />} label="Remove" />
            <FormControlLabel value="add" control={<Radio size="small" />} label="Add" />
          </RadioGroup>
        </FormControl>
        <TextField
          required
          label={`Quantity (${unitLabel(lot.unit, 2)})`}
          type="number"
          inputProps={{ min: 1, step: 1 }}
          value={quantity}
          error={Boolean(quantityError)}
          helperText={quantityError}
          onChange={(e) => setQuantity(e.target.value)}
          sx={{ width: 160 }}
        />
        {isRemove && (
          <FormControl fullWidth required error={Boolean(reasonError)}>
            <InputLabel id="adjust-reason-label">Reason</InputLabel>
            <Select
              labelId="adjust-reason-label"
              label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as InventoryAdjustmentReason)}
            >
              {INVENTORY_ADJUSTMENT_REASONS.map((option) => (
                <MenuItem key={option} value={option}>
                  {INVENTORY_ENTRY_REASON_LABELS[option]}
                </MenuItem>
              ))}
            </Select>
            {reasonError && <FormHelperText>{reasonError}</FormHelperText>}
          </FormControl>
        )}
        {isRemove && reason === 'other' ? (
          <TextField
            required
            fullWidth
            label="What Happened"
            value={note}
            error={Boolean(noteError)}
            helperText={noteError}
            onChange={(e) => setNote(e.target.value)}
          />
        ) : null}
      </Box>
    </AppDialog>
  );
}
