import { Box, capitalize, TextField, Typography } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { adjustMedicationInventory } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { useApiClients } from 'src/hooks/useAppClients';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { InventoryDrugRow, InventoryLotRow } from 'utils/lib/types/api/config/in-house-medications';
import { formatQuantity, unitLabel } from './inventory.helpers';

interface CountLotDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  drug: InventoryDrugRow;
  lot: InventoryLotRow;
  locationName: string;
}

export default function CountLotDialog({
  open,
  onClose,
  onSaved,
  drug,
  lot,
  locationName,
}: CountLotDialogProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [counted, setCounted] = useState('');
  const [saving, setSaving] = useState(false);
  // The error shows only once Save Count has been tried.
  const [attempted, setAttempted] = useState(false);

  const count = counted.trim() === '' ? undefined : Number(counted);
  const difference = count === undefined ? undefined : count - lot.onHand;

  const countValid = count !== undefined && Number.isInteger(count) && count >= 0;
  const countError = attempted && !countValid ? 'Enter a whole number of 0 or more' : undefined;

  const save = async (): Promise<void> => {
    if (!oystehrZambda || saving) return;
    setAttempted(true);
    if (!countValid || count === undefined) return;
    setSaving(true);
    try {
      const { entry } = await adjustMedicationInventory(oystehrZambda, {
        action: 'count',
        lotId: lot.id,
        counted: count,
      });
      enqueueSnackbar(
        entry.quantity === 0
          ? `Counted lot ${lot.lotNumber}: no difference`
          : `Counted lot ${lot.lotNumber}: recorded ${formatQuantity(entry.quantity, lot.unit, { signed: true })}`,
        { variant: 'success' }
      );
      onSaved();
      onClose();
    } catch (error) {
      console.error('Error saving count', error);
      enqueueSnackbar(getApiError({ error, defaultError: 'Failed to save count' }), { variant: 'error' });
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
      title="Count lot"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      primary={{ label: 'Save Count', loading: saving }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {drug.name} · Lot {lot.lotNumber} · {locationName}
        </Typography>
        <TextField
          required
          label={`${capitalize(unitLabel(lot.unit, 2))} on the Shelf`}
          type="number"
          inputProps={{ min: 0, step: 1 }}
          value={counted}
          error={Boolean(countError)}
          helperText={countError}
          onChange={(e) => setCounted(e.target.value)}
          sx={{ width: 160 }}
        />
        <Typography>
          Ottehr expects <b style={{ fontWeight: 500 }}>{formatQuantity(lot.onHand, lot.unit)}</b>.
          {difference === undefined ? null : difference === 0 ? (
            <> Saving records &quot;no difference&quot;.</>
          ) : (
            <>
              {' '}
              Saving records <b style={{ fontWeight: 500 }}>
                {formatQuantity(difference, lot.unit, { signed: true })}
              </b>{' '}
              as &quot;Count adjustment&quot;.
            </>
          )}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          If the count matches, it&apos;s recorded as &quot;no difference&quot;. Multi-use items are counted as
          containers.
        </Typography>
      </Box>
    </AppDialog>
  );
}
