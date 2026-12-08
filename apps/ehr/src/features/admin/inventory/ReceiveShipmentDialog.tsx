import { otherColors } from '@ehrTheme/colors';
import {
  Box,
  Button,
  capitalize,
  FormControl,
  FormHelperText,
  GridLegacy as Grid,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { AdapterLuxon } from '@mui/x-date-pickers/AdapterLuxon';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { Medication } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useEffect, useState } from 'react';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useApiClients } from 'src/hooks/useAppClients';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import {
  InHouseMedicationInventory,
  LookupNdcResponse,
  MEDICATION_COUNTED_AS_LABELS,
  ReceiveExpirationConflict,
  ReceiveMedicationShipmentInput,
} from 'utils/lib/types/api/config/in-house-medications';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { formatExpiration, inventoryButtonSx, storedLocationId, unitLabel } from './inventory.helpers';
import { useLastReceivedLot } from './inventory.queries';

interface ReceiveShipmentDialogProps {
  open: boolean;
  onClose: () => void;
  onReceived?: () => void;
  medication: Medication & { id: string };
  inventory: InHouseMedicationInventory;
  locations: { id: string; name: string }[];
}

interface ReceiveFormState {
  ndc: string;
  manufacturer: string;
  lotNumber: string;
  expirationDate: DateTime | null;
  quantity: string;
  locationId: string;
  vendor: string;
}

type LookupState = { status: 'idle' | 'loading' } | LookupNdcResponse;

const NDC_LOOKUP_DEBOUNCE_MS = 600;

const LOOKUP_MESSAGES: Partial<Record<LookupState['status'], (ndc: string) => string>> = {
  loading: (ndc) => `Looking up NDC ${ndc} in the FDA NDC directory…`,
  unavailable: () => 'FDA NDC directory lookup unavailable. Check the box before saving.',
  'not-found': (ndc) => `NDC ${ndc} is not in the FDA NDC directory. Check the box before saving.`,
};

export default function ReceiveShipmentDialog({
  open,
  onClose,
  onReceived,
  medication,
  inventory,
  locations,
}: ReceiveShipmentDialogProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [form, setForm] = useState<ReceiveFormState>(() => ({
    ndc: '',
    manufacturer: '',
    lotNumber: '',
    expirationDate: null,
    quantity: '',
    locationId: storedLocationId(locations) ?? locations[0]?.id ?? '',
    vendor: '',
  }));
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<ReceiveExpirationConflict | undefined>(undefined);
  const [mismatchConfirmOpen, setMismatchConfirmOpen] = useState(false);
  // Field errors show only once Receive has been tried.
  const [attempted, setAttempted] = useState(false);
  const setField = <K extends keyof ReceiveFormState>(field: K, value: ReceiveFormState[K]): void =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const name = getMedicationName(medication) ?? '';
  const units = MEDICATION_COUNTED_AS_LABELS[inventory.countedAs];
  const quantity = Number(form.quantity);

  const lastReceivedLot = useLastReceivedLot(medication.id);
  const prefilledFromLastLot = Boolean(lastReceivedLot.data);
  useEffect(() => {
    const lastLot = lastReceivedLot.data;
    if (!lastLot) return;
    setForm((prev) => ({
      ...prev,
      ndc: prev.ndc || (lastLot.ndc ?? ''),
      manufacturer: prev.manufacturer || (lastLot.manufacturer ?? ''),
      vendor: prev.vendor || (lastLot.vendor ?? ''),
    }));
  }, [lastReceivedLot.data]);

  useEffect(() => {
    const ndc = form.ndc.trim();
    if (!oystehrZambda || !ndc) {
      setLookup({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setLookup({ status: 'loading' });
    const timer = setTimeout(() => {
      lookupNdc(oystehrZambda, { ndc, medicationId: medication.id })
        .then((result) => {
          if (cancelled) return;
          setLookup(result);
          if (result.product?.manufacturer) setField('manufacturer', result.product.manufacturer);
        })
        .catch((error) => {
          console.error('Error looking up NDC', error);
          if (!cancelled) setLookup({ status: 'unavailable' });
        });
    }, NDC_LOOKUP_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [form.ndc, oystehrZambda, medication.id]);

  const locationName = locations.find((location) => location.id === form.locationId)?.name ?? 'the location';

  const receive = async (expirationConflict?: ReceiveMedicationShipmentInput['expirationConflict']): Promise<void> => {
    if (!oystehrZambda || !form.expirationDate) return;
    setSaving(true);
    try {
      const result = await receiveMedicationShipment(oystehrZambda, {
        medicationId: medication.id,
        locationId: form.locationId,
        lotNumber: form.lotNumber.trim(),
        expirationDate: form.expirationDate.toISODate() ?? '',
        quantity,
        ndc: form.ndc.trim(),
        manufacturer: form.manufacturer.trim() || undefined,
        vendor: form.vendor.trim() || undefined,
        expirationConflict,
        lotId: expirationConflict === 'correct-existing' ? conflict?.lotId : undefined,
      });
      if ('expirationConflict' in result) {
        setConflict(result.expirationConflict);
        return;
      }
      setConflict(undefined);
      onReceived?.();
      enqueueSnackbar(`Received ${quantity} ${units.plural} of ${name} at ${locationName}`, { variant: 'success' });
      onClose();
    } catch (error) {
      console.error('Error receiving shipment', error);
      enqueueSnackbar(getApiError({ error, defaultError: 'Failed to receive shipment' }), { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const mismatch = lookup.status === 'mismatch';
  const lookupPending = lookup.status === 'loading';

  const errors = {
    ndc: !form.ndc.trim() ? 'Enter the NDC from the box' : undefined,
    lotNumber: !form.lotNumber.trim() ? 'Enter the lot number' : undefined,
    expirationDate: !form.expirationDate?.isValid ? 'Enter a valid expiration date' : undefined,
    quantity: !(Number.isInteger(quantity) && quantity >= 1) ? 'Enter a whole number of 1 or more' : undefined,
    locationId: !form.locationId ? 'Select a location' : undefined,
  };
  const shownError = (field: keyof typeof errors): string | undefined => (attempted ? errors[field] : undefined);

  const submit = (): void => {
    // The NDC lookup decides whether a mismatch must be confirmed first, so nothing is received before it answers.
    if (lookupPending || saving) return;
    setAttempted(true);
    if (Object.values(errors).some(Boolean)) return;
    if (mismatch) setMismatchConfirmOpen(true);
    else void receive();
  };
  const product = 'product' in lookup ? lookup.product : undefined;
  const unitsLabel = capitalize(units.plural);
  const receiveLabel = quantity > 0 ? `Receive ${quantity} ${unitsLabel}` : `Receive ${unitsLabel}`;
  const lookupPanel = ((): ReactElement | null => {
    if (lookup.status === 'idle') return null;
    const message = LOOKUP_MESSAGES[lookup.status];
    if (message) {
      return (
        <Typography variant="body2" color="text.secondary">
          {message(form.ndc.trim())}
        </Typography>
      );
    }
    if (lookup.status === 'mismatch') {
      return (
        <Box
          sx={{
            backgroundColor: otherColors.lightErrorBg,
            borderRadius: 1,
            px: 1.5,
            py: 1.25,
            color: otherColors.lightErrorText,
          }}
        >
          <Typography variant="body2">
            NDC {product?.packageNdc ?? form.ndc.trim()} is {product?.name ?? 'a different medication'}, not {name}.
            Check the box before saving.
          </Typography>
        </Box>
      );
    }
    return (
      <Box sx={{ backgroundColor: otherColors.infoAlert, borderRadius: 2, px: 1.5, py: 1 }}>
        <Typography variant="body2" fontWeight={700}>
          FDA NDC directory
        </Typography>
        <Typography variant="body2">{[product?.name, product?.manufacturer].filter(Boolean).join(' · ')}</Typography>
        {product?.packageDescription ? (
          <Typography variant="body2" color="text.secondary">
            {product.packageDescription}
          </Typography>
        ) : null}
        <Typography variant="body2" sx={{ color: otherColors.darkGreenText, mt: 0.25 }}>
          Matches this medication
        </Typography>
      </Box>
    );
  })();

  return (
    <>
      <AppDialog
        variant="form"
        size="m"
        open={open}
        onClose={onClose}
        title="Receive shipment"
        subtitle={`${name} · counted in ${units.plural}`}
        data-testid={dataTestIds.receiveShipmentDialog.dialog}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        primary={{
          label: receiveLabel,
          loading: saving,
          // Only while the NDC lookup is answering: nothing to fix in the dialog then.
          disabled: lookupPending,
          'data-testid': dataTestIds.receiveShipmentDialog.receiveButton,
        }}
      >
        <Grid container spacing={2} sx={{ pt: 1 }}>
          <Grid item xs={6}>
            <TextField
              fullWidth
              required
              label="NDC From the Box"
              value={form.ndc}
              onChange={(e) => setField('ndc', e.target.value)}
              error={Boolean(shownError('ndc'))}
              helperText={shownError('ndc')}
              inputProps={{ 'data-testid': dataTestIds.receiveShipmentDialog.ndcField }}
            />
          </Grid>
          <Grid item xs={6}>
            <TextField
              fullWidth
              label="Manufacturer"
              value={form.manufacturer}
              onChange={(e) => setField('manufacturer', e.target.value)}
            />
          </Grid>
          {lookupPanel ? (
            <Grid item xs={12}>
              {lookupPanel}
            </Grid>
          ) : null}
          <Grid item xs={4}>
            <TextField
              fullWidth
              required
              label="Lot Number"
              value={form.lotNumber}
              onChange={(e) => setField('lotNumber', e.target.value)}
              error={Boolean(shownError('lotNumber'))}
              helperText={shownError('lotNumber')}
              inputProps={{ 'data-testid': dataTestIds.receiveShipmentDialog.lotNumberField }}
            />
          </Grid>
          <Grid item xs={4}>
            <LocalizationProvider dateAdapter={AdapterLuxon}>
              <DatePicker
                label="Expiration Date"
                value={form.expirationDate}
                onChange={(value) => setField('expirationDate', value)}
                format={DISPLAY_DATE_FORMAT}
                slotProps={{
                  textField: {
                    fullWidth: true,
                    required: true,
                    // Only when there is an error, so the picker's own error state is otherwise left alone.
                    ...(shownError('expirationDate') ? { error: true, helperText: shownError('expirationDate') } : {}),
                  },
                }}
              />
            </LocalizationProvider>
          </Grid>
          <Grid item xs={4}>
            <TextField
              fullWidth
              required
              label={`Quantity (${units.plural})`}
              type="number"
              inputProps={{ min: 1, step: 1, 'data-testid': dataTestIds.receiveShipmentDialog.quantityField }}
              value={form.quantity}
              onChange={(e) => setField('quantity', e.target.value)}
              error={Boolean(shownError('quantity'))}
              helperText={shownError('quantity')}
            />
          </Grid>
          <Grid item xs={6}>
            <FormControl fullWidth required error={Boolean(shownError('locationId'))}>
              <InputLabel id="receive-location-label">Location</InputLabel>
              <Select
                labelId="receive-location-label"
                label="Location"
                value={form.locationId}
                onChange={(e) => setField('locationId', e.target.value)}
              >
                {locations.map((location) => (
                  <MenuItem key={location.id} value={location.id}>
                    {location.name}
                  </MenuItem>
                ))}
              </Select>
              {shownError('locationId') && <FormHelperText>{shownError('locationId')}</FormHelperText>}
            </FormControl>
          </Grid>
          <Grid item xs={6}>
            <TextField
              fullWidth
              label="Vendor (optional)"
              value={form.vendor}
              onChange={(e) => setField('vendor', e.target.value)}
            />
          </Grid>
          {prefilledFromLastLot || lastReceivedLot.isError ? (
            <Grid item xs={12}>
              <Typography variant="body2" color="text.secondary">
                {lastReceivedLot.isError
                  ? "Couldn't load the last lot received."
                  : 'NDC, manufacturer and vendor are filled from the last lot received.'}
              </Typography>
            </Grid>
          ) : null}
        </Grid>
      </AppDialog>
      <AppDialog
        variant="destructive"
        open={mismatchConfirmOpen}
        onClose={() => setMismatchConfirmOpen(false)}
        title="Receive under a different medication?"
        primary={{
          label: receiveLabel,
          loading: saving,
          // receive reports its own errors and never rejects; a conflict it finds opens its own dialog.
          onClick: async () => {
            await receive();
            setMismatchConfirmOpen(false);
          },
        }}
      >
        {`The FDA NDC directory says NDC ${product?.packageNdc ?? form.ndc.trim()} is ${
          product?.name ?? 'a different medication'
        }, not ${name}.`}
      </AppDialog>
      {conflict && form.expirationDate ? (
        <ExpirationConflictDialog
          conflict={conflict}
          lotNumber={form.lotNumber.trim()}
          locationName={locationName}
          enteredDate={form.expirationDate.toISODate() ?? ''}
          saving={saving}
          onChoose={(choice) => void receive(choice)}
          onBack={() => setConflict(undefined)}
        />
      ) : null}
    </>
  );
}

function ExpirationConflictDialog({
  conflict,
  lotNumber,
  locationName,
  enteredDate,
  saving,
  onChoose,
  onBack,
}: {
  conflict: ReceiveExpirationConflict;
  lotNumber: string;
  locationName: string;
  enteredDate: string;
  saving: boolean;
  onChoose: (choice: NonNullable<ReceiveMedicationShipmentInput['expirationConflict']>) => void;
  onBack: () => void;
}): ReactElement {
  const existing = formatExpiration(conflict.expirationDate);
  const entered = formatExpiration(enteredDate);
  const onHand = `${conflict.onHand} ${unitLabel(conflict.unit, conflict.onHand)}`;
  const choices: {
    choice: NonNullable<ReceiveMedicationShipmentInput['expirationConflict']>;
    label: string;
    help: string;
  }[] = [
    {
      choice: 'separate-lot',
      label: 'Add as a Separate Lot',
      help: 'Creates a new lot with the new expiration date. The existing lot and its stock history remain unchanged.',
    },
    {
      choice: 'correct-existing',
      label: `Correct the Existing Lot to ${entered}`,
      help: "Updates the existing lot's expiration date and adds the received quantity to it. The correction is recorded in stock history.",
    },
  ];
  return (
    <AppDialog
      variant="form"
      size="xs"
      open
      onClose={onBack}
      title="Lot already exists"
      busy={saving}
      dismiss={{ label: 'Cancel' }}
    >
      <Typography>
        Lot {lotNumber} already exists at {locationName} with expiration {existing}. Current balance: {onHand}.
      </Typography>
      <Typography sx={{ mt: 1 }}>You entered {entered}.</Typography>
      <Stack spacing={2} sx={{ mt: 2 }}>
        {choices.map(({ choice, label, help }) => (
          <Box key={choice}>
            <Button variant="contained" loading={saving} sx={inventoryButtonSx} onClick={() => onChoose(choice)}>
              {label}
            </Button>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {help}
            </Typography>
          </Box>
        ))}
      </Stack>
    </AppDialog>
  );
}
