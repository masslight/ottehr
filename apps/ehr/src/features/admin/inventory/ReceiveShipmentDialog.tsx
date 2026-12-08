import { otherColors } from '@ehrTheme/colors';
import {
  Box,
  Button,
  capitalize,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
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
import { ReactElement, useEffect, useRef, useState } from 'react';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { ConfirmationDialog } from 'src/components/ConfirmationDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useApiClients } from 'src/hooks/useAppClients';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { isExpirationDatePast, isVaccineCatalogMedication } from 'utils/lib/fhir/medication-inventory';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import {
  InHouseMedicationInventory,
  LookupNdcResponse,
  MEDICATION_COUNTED_AS_LABELS,
  ReceiveExpirationConflict,
  ReceiveMedicationShipmentInput,
} from 'utils/lib/types/api/config/in-house-medications';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import {
  VACCINE_FUNDING_SOURCE_LABELS,
  VACCINE_FUNDING_SOURCES,
  VaccineFundingSource,
} from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { getMvxManufacturer } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { formatExpiration, formatQuantity, inventoryButtonSx, storedLocationId, unitLabel } from './inventory.helpers';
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
  mvx: string;
  lotNumber: string;
  expirationDate: DateTime | null;
  quantity: string;
  locationId: string;
  vendor: string;
  fundingSource: VaccineFundingSource | '';
}

type LookupState = { status: 'idle' | 'loading' } | LookupNdcResponse;

const NDC_LOOKUP_DEBOUNCE_MS = 600;

// A medication box is looked up in the FDA NDC directory, a vaccine box in the CDC NDC crosswalk.
const FDA_DIRECTORY = 'FDA NDC directory';
const CDC_CROSSWALK = 'CDC NDC crosswalk';

const LOOKUP_MESSAGES: Partial<Record<LookupState['status'], (ndc: string, source: string) => string>> = {
  loading: (ndc, source) => `Looking up NDC ${ndc} in the ${source}…`,
  unavailable: (_ndc, source) => `${source} lookup unavailable. Check the box before saving.`,
  'not-found': (ndc, source) => `NDC ${ndc} is not in the ${source}. Check the box before saving.`,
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
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<ReceiveFormState>(() => ({
    ndc: '',
    manufacturer: '',
    mvx: '',
    lotNumber: '',
    expirationDate: null,
    quantity: '',
    locationId: storedLocationId(locations) ?? locations[0]?.id ?? '',
    vendor: '',
    fundingSource: '',
  }));
  const isVaccine = isVaccineCatalogMedication(medication);
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<ReceiveExpirationConflict | undefined>(undefined);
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
      mvx: prev.mvx || (lastLot.mvx ?? ''),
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
          if (result.vaccine) {
            // A vaccine's manufacturer is picked from the manufacturers list: the box picks it by its MVX code.
            const boxManufacturer = getMvxManufacturer(result.vaccine.mvx);
            if (boxManufacturer) setField('mvx', boxManufacturer.mvx);
          } else if (result.product?.manufacturer) setField('manufacturer', result.product.manufacturer);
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
    if (!oystehrZambda || !form.expirationDate || (isVaccine && (!form.fundingSource || !form.mvx))) return;
    setSaving(true);
    try {
      const result = await receiveMedicationShipment(oystehrZambda, {
        medicationId: medication.id,
        locationId: form.locationId,
        lotNumber: form.lotNumber.trim(),
        expirationDate: form.expirationDate.toISODate() ?? '',
        quantity,
        ndc: form.ndc.trim(),
        vendor: form.vendor.trim() || undefined,
        ...(isVaccine && form.fundingSource
          ? { mvx: form.mvx, fundingSource: form.fundingSource }
          : { manufacturer: form.manufacturer.trim() || undefined }),
        expirationConflict,
        lotId: expirationConflict === 'correct-existing' ? conflict?.lotId : undefined,
      });
      if ('expirationConflict' in result) {
        setConflict(result.expirationConflict);
        return;
      }
      setConflict(undefined);
      onReceived?.();
      enqueueSnackbar(`Received ${formatQuantity(quantity, inventory.countedAs)} of ${name} at ${locationName}`, {
        variant: 'success',
      });
      if (result.manufacturerMismatch) {
        const { lotManufacturer, shipmentManufacturer } = result.manufacturerMismatch;
        enqueueSnackbar(
          `Quantity successfully received. The manufacturer was not changed: lot ${form.lotNumber.trim()} is already recorded as ${
            lotManufacturer.name
          }, while ${
            shipmentManufacturer.name
          } was selected for this shipment. The existing manufacturer remains assigned to the lot.`,
          { variant: 'warning', autoHideDuration: 12000 }
        );
      }
      onClose();
    } catch (error) {
      console.error('Error receiving shipment', error);
      enqueueSnackbar(getApiError({ error, defaultError: 'Failed to receive shipment' }), { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const mismatch = lookup.status === 'mismatch';
  const product = 'product' in lookup ? lookup.product : undefined;
  const lookupSource = isVaccine ? CDC_CROSSWALK : FDA_DIRECTORY;
  // What the box is: for a vaccine, the vaccine the crosswalk says it is.
  const boxName =
    ('vaccine' in lookup ? lookup.vaccine?.vaccineName : undefined) ??
    product?.name ??
    `a different ${isVaccine ? 'vaccine' : 'medication'}`;
  const expirationIso = form.expirationDate?.toISODate() ?? undefined;
  const expired = isVaccine && isExpirationDatePast(expirationIso, DateTime.now().toISODate() ?? '');
  const expiredText = `This lot expired on ${formatExpiration(expirationIso)}.`;
  const unitsLabel = capitalize(unitLabel(inventory.countedAs, quantity > 0 ? quantity : 2));
  const receiveLabel = quantity > 0 ? `Receive ${quantity} ${unitsLabel}` : `Receive ${unitsLabel}`;
  const lookupPanel = ((): ReactElement | null => {
    if (lookup.status === 'idle') return null;
    const message = LOOKUP_MESSAGES[lookup.status];
    if (message) {
      return (
        <Typography variant="body2" color="text.secondary">
          {message(form.ndc.trim(), lookupSource)}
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
            NDC {product?.packageNdc ?? form.ndc.trim()} is {boxName}, not {name}. Check the box before saving.
          </Typography>
        </Box>
      );
    }
    return (
      <Box sx={{ backgroundColor: otherColors.infoAlert, borderRadius: 2, px: 1.5, py: 1 }}>
        <Typography variant="body2" fontWeight={700}>
          {lookupSource}
        </Typography>
        <Typography variant="body2">{[product?.name, product?.manufacturer].filter(Boolean).join(' · ')}</Typography>
        {product?.packageDescription ? (
          <Typography variant="body2" color="text.secondary">
            {product.packageDescription}
          </Typography>
        ) : null}
        <Typography variant="body2" sx={{ color: otherColors.darkGreenText, mt: 0.25 }}>
          Matches this {isVaccine ? 'vaccine' : 'medication'}
        </Typography>
      </Box>
    );
  })();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      data-testid={dataTestIds.receiveShipmentDialog.dialog}
    >
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          if (!mismatch && !expired) void receive();
        }}
      >
        <DialogTitle component="div">
          <Typography variant="h5" color="primary.dark">
            Receive Shipment
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {name} · counted in {units.plural}
          </Typography>
        </DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ pt: 1 }}>
            <Grid item xs={6}>
              <TextField
                fullWidth
                required
                label="NDC From the Box"
                value={form.ndc}
                onChange={(e) => setField('ndc', e.target.value)}
                inputProps={{ 'data-testid': dataTestIds.receiveShipmentDialog.ndcField }}
              />
            </Grid>
            <Grid item xs={6}>
              {isVaccine ? (
                <FormControl fullWidth required>
                  <InputLabel id="receive-manufacturer-label">Manufacturer</InputLabel>
                  <Select
                    labelId="receive-manufacturer-label"
                    label="Manufacturer"
                    value={form.mvx}
                    onChange={(e) => setField('mvx', e.target.value)}
                    data-testid={dataTestIds.receiveShipmentDialog.manufacturerSelect}
                  >
                    {MVX_MANUFACTURERS.map((manufacturer) => (
                      <MenuItem key={manufacturer.mvx} value={manufacturer.mvx}>
                        {manufacturer.name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              ) : (
                <TextField
                  fullWidth
                  label="Manufacturer"
                  value={form.manufacturer}
                  onChange={(e) => setField('manufacturer', e.target.value)}
                />
              )}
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
                  slotProps={{ textField: { fullWidth: true, required: true } }}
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
              />
            </Grid>
            <Grid item xs={6}>
              <FormControl fullWidth required>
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
              </FormControl>
            </Grid>
            <Grid item xs={isVaccine ? 3 : 6}>
              <TextField
                fullWidth
                label="Vendor (optional)"
                value={form.vendor}
                onChange={(e) => setField('vendor', e.target.value)}
              />
            </Grid>
            {isVaccine ? (
              <Grid item xs={3}>
                <FormControl fullWidth required>
                  <InputLabel id="receive-funding-source-label">Funding source</InputLabel>
                  <Select
                    labelId="receive-funding-source-label"
                    label="Funding source"
                    value={form.fundingSource}
                    onChange={(e) => setField('fundingSource', e.target.value as VaccineFundingSource)}
                    data-testid={dataTestIds.receiveShipmentDialog.fundingSourceSelect}
                  >
                    {VACCINE_FUNDING_SOURCES.map((source) => (
                      <MenuItem key={source} value={source}>
                        {VACCINE_FUNDING_SOURCE_LABELS[source]}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
            ) : null}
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
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={onClose} sx={inventoryButtonSx}>
            Cancel
          </Button>
          {mismatch || expired ? (
            <ConfirmationDialog
              title={
                mismatch
                  ? `Receive under a different ${isVaccine ? 'vaccine' : 'medication'}?`
                  : 'Receive an expired lot?'
              }
              description={
                mismatch
                  ? `The ${lookupSource} says NDC ${
                      product?.packageNdc ?? form.ndc.trim()
                    } is ${boxName}, not ${name}.${expired ? ` ${expiredText}` : ''}`
                  : expiredText
              }
              response={() => receive()}
              actionButtons={{
                proceed: { text: receiveLabel, color: 'error', loading: saving },
                back: mismatch ? undefined : { text: 'Change date' },
                reverse: true,
              }}
            >
              {(showDialog) => (
                <Button
                  type="button"
                  variant="contained"
                  loading={saving}
                  sx={inventoryButtonSx}
                  data-testid={dataTestIds.receiveShipmentDialog.receiveButton}
                  onClick={() => {
                    if (formRef.current?.reportValidity()) showDialog();
                  }}
                >
                  {receiveLabel}
                </Button>
              )}
            </ConfirmationDialog>
          ) : (
            <Button
              type="submit"
              variant="contained"
              loading={saving}
              disabled={lookup.status === 'loading'}
              sx={inventoryButtonSx}
              data-testid={dataTestIds.receiveShipmentDialog.receiveButton}
            >
              {receiveLabel}
            </Button>
          )}
        </DialogActions>
      </form>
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
    </Dialog>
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
    <Dialog open onClose={onBack} maxWidth="xs" fullWidth>
      <DialogTitle component={Typography} variant="h5" color="primary.dark" sx={{ pb: 1 }}>
        Lot {lotNumber} already exists at {locationName} with expiration {existing}. Current balance: {onHand}.
      </DialogTitle>
      <DialogContent sx={{ pb: 2 }}>
        <Typography>You entered {entered}.</Typography>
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
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="outlined" onClick={onBack} disabled={saving} sx={inventoryButtonSx}>
          Cancel
        </Button>
      </DialogActions>
    </Dialog>
  );
}
