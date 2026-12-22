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
import { ReactElement, useEffect, useRef, useState } from 'react';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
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
import {
  isDashed542Ndc,
  NDC_FORMAT_ERROR_MESSAGE,
  toDashed542Ndc,
} from 'utils/lib/types/data/billing/billing.constants';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import {
  VACCINE_FUNDING_SOURCE_LABELS,
  VACCINE_FUNDING_SOURCES,
  VaccineFundingSource,
} from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { getMvxManufacturer, ndcVaccineName } from 'utils/lib/types/data/immunization/vaccine-lookup';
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

interface ShipmentContext {
  lookup: LookupState;
  shipment: string;
}

const sameShipment = (pending: ShipmentContext | undefined, current: ShipmentContext): boolean =>
  pending?.lookup === current.lookup && pending.shipment === current.shipment;

const NDC_LOOKUP_DEBOUNCE_MS = 600;

const LOOKUP_MESSAGES: Partial<Record<LookupState['status'], (ndc: string) => string>> = {
  loading: (ndc) => `Looking up NDC ${ndc} in the FDA NDC directory…`,
  unavailable: () => 'FDA NDC directory lookup unavailable. Check the box before saving.',
  'not-found': (ndc) => `NDC ${ndc} is not in the FDA NDC directory. Check the box before saving.`,
};

const VACCINE_LOOKUP_MESSAGES: Partial<Record<LookupState['status'], (ndc: string) => string>> = {
  loading: (ndc) => `Looking up NDC ${ndc} in the CDC NDC crosswalk…`,
  unavailable: () => 'CDC NDC crosswalk lookup unavailable. Check the box before saving.',
  'not-found': (ndc) => `NDC ${ndc} could not be identified in the CDC NDC crosswalk. Check the box before saving.`,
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
  const [conflictFor, setConflictFor] = useState<ShipmentContext & { conflict: ReceiveExpirationConflict }>();
  const [confirmFor, setConfirmFor] = useState<ShipmentContext>();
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
          if (isVaccine) {
            const manufacturer = result.status === 'match' ? getMvxManufacturer(result.vaccine?.mvx) : undefined;
            if (manufacturer) setField('mvx', manufacturer.mvx);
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
  }, [form.ndc, oystehrZambda, medication.id, isVaccine]);

  const locationName = locations.find((location) => location.id === form.locationId)?.name ?? 'the location';
  const shipment: ReceiveMedicationShipmentInput | undefined =
    form.expirationDate && (!isVaccine || (form.fundingSource && form.mvx))
      ? {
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
        }
      : undefined;
  const context: ShipmentContext = { lookup, shipment: JSON.stringify(shipment) };
  const latestContext = useRef(context);
  latestContext.current = context;
  if (confirmFor && !sameShipment(confirmFor, context)) setConfirmFor(undefined);
  if (conflictFor && !sameShipment(conflictFor, context)) setConflictFor(undefined);
  const conflict = sameShipment(conflictFor, context) ? conflictFor?.conflict : undefined;
  const confirmOpen = sameShipment(confirmFor, context);

  const receive = async (expirationConflict?: ReceiveMedicationShipmentInput['expirationConflict']): Promise<void> => {
    if (!oystehrZambda || !shipment || (expirationConflict && !conflict)) return;
    const submitted = context;
    setSaving(true);
    try {
      const result = await receiveMedicationShipment(oystehrZambda, {
        ...shipment,
        expirationConflict,
        lotId: expirationConflict === 'correct-existing' ? conflict?.lotId : undefined,
      });
      if ('expirationConflict' in result) {
        if (sameShipment(submitted, latestContext.current)) {
          setConflictFor({ ...submitted, conflict: result.expirationConflict });
        } else {
          enqueueSnackbar(
            `Shipment not received. Lot ${shipment.lotNumber} at ${locationName} has a different expiration date, and the shipment details have changed. Review the details and try again.`,
            { variant: 'warning', autoHideDuration: 12000 }
          );
        }
        return;
      }
      setConflictFor(undefined);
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
  const lookupPending = lookup.status === 'loading';
  const expirationIso = form.expirationDate?.toISODate() ?? undefined;
  const expired = isVaccine && isExpirationDatePast(expirationIso, DateTime.now().toISODate() ?? '');

  const errors = {
    ndc: !form.ndc.trim()
      ? 'Enter the NDC from the box'
      : !isDashed542Ndc(toDashed542Ndc(form.ndc))
      ? NDC_FORMAT_ERROR_MESSAGE
      : undefined,
    lotNumber: !form.lotNumber.trim() ? 'Enter the lot number' : undefined,
    expirationDate: !form.expirationDate?.isValid ? 'Enter a valid expiration date' : undefined,
    quantity: !(Number.isInteger(quantity) && quantity >= 1) ? 'Enter a whole number of 1 or more' : undefined,
    locationId: !form.locationId ? 'Select a location' : undefined,
    mvx: isVaccine && !form.mvx ? 'Select a manufacturer' : undefined,
    fundingSource: isVaccine && !form.fundingSource ? 'Select a funding source' : undefined,
  };
  const shownError = (field: keyof typeof errors): string | undefined => (attempted ? errors[field] : undefined);

  const submit = (): void => {
    // The NDC lookup decides whether a mismatch must be confirmed first, so nothing is received before it answers.
    if (lookupPending || saving) return;
    setAttempted(true);
    if (Object.values(errors).some(Boolean)) return;
    // A wrong medication or an expired vaccine lot is confirmed before it is received.
    if (mismatch || expired) setConfirmFor(context);
    else void receive();
  };
  const product = 'product' in lookup ? lookup.product : undefined;
  const vaccine = 'vaccine' in lookup ? lookup.vaccine : undefined;
  const kind = isVaccine ? 'vaccine' : 'medication';
  const lookupSource = isVaccine ? 'CDC NDC crosswalk' : 'FDA NDC directory';
  const displayNdc = vaccine?.displayNdc ?? product?.packageNdc ?? form.ndc.trim();
  const packageName = vaccine ? ndcVaccineName(vaccine) : product?.name ?? `a different ${kind}`;
  const packageLine = (
    vaccine ? [vaccine.name, getMvxManufacturer(vaccine.mvx)?.name] : [product?.name, product?.manufacturer]
  )
    .filter(Boolean)
    .join(' · ');
  const expiredText = `This lot expired on ${formatExpiration(expirationIso)}.`;
  const unitsLabel = capitalize(unitLabel(inventory.countedAs, quantity > 0 ? quantity : 2));
  const receiveLabel = quantity > 0 ? `Receive ${quantity} ${unitsLabel}` : `Receive ${unitsLabel}`;
  const lookupPanel = ((): ReactElement | null => {
    if (lookup.status === 'idle') return null;
    const message = (isVaccine ? VACCINE_LOOKUP_MESSAGES : LOOKUP_MESSAGES)[lookup.status];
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
            NDC {displayNdc} is {packageName}, not {name}. Check the box before saving.
          </Typography>
          {vaccine ? <Typography variant="body2">{packageLine}</Typography> : null}
        </Box>
      );
    }
    return (
      <Box sx={{ backgroundColor: otherColors.infoAlert, borderRadius: 2, px: 1.5, py: 1 }}>
        <Typography variant="body2" fontWeight={700}>
          {lookupSource}
        </Typography>
        <Typography variant="body2">{packageLine}</Typography>
        {product?.packageDescription ? (
          <Typography variant="body2" color="text.secondary">
            {product.packageDescription}
          </Typography>
        ) : null}
        <Typography variant="body2" sx={{ color: otherColors.darkGreenText, mt: 0.25 }}>
          Matches this {kind}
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
              disabled={saving}
              onChange={(e) => setField('ndc', e.target.value)}
              error={Boolean(shownError('ndc'))}
              helperText={shownError('ndc')}
              inputProps={{ 'data-testid': dataTestIds.receiveShipmentDialog.ndcField }}
            />
          </Grid>
          <Grid item xs={6}>
            {isVaccine ? (
              <FormControl fullWidth required error={Boolean(shownError('mvx'))} disabled={saving}>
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
                {shownError('mvx') && <FormHelperText>{shownError('mvx')}</FormHelperText>}
              </FormControl>
            ) : (
              <TextField
                fullWidth
                label="Manufacturer"
                value={form.manufacturer}
                disabled={saving}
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
              disabled={saving}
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
                disabled={saving}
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
              disabled={saving}
              error={Boolean(shownError('quantity'))}
              helperText={shownError('quantity')}
            />
          </Grid>
          <Grid item xs={6}>
            <FormControl fullWidth required error={Boolean(shownError('locationId'))} disabled={saving}>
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
          <Grid item xs={isVaccine ? 3 : 6}>
            <TextField
              fullWidth
              label="Vendor (optional)"
              value={form.vendor}
              disabled={saving}
              onChange={(e) => setField('vendor', e.target.value)}
            />
          </Grid>
          {isVaccine ? (
            <Grid item xs={3}>
              <FormControl fullWidth required error={Boolean(shownError('fundingSource'))} disabled={saving}>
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
                {shownError('fundingSource') && <FormHelperText>{shownError('fundingSource')}</FormHelperText>}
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
      </AppDialog>
      <AppDialog
        variant="destructive"
        open={confirmOpen}
        onClose={() => setConfirmFor(undefined)}
        title={mismatch ? `Receive under a different ${kind}?` : 'Receive an expired lot?'}
        dismiss={mismatch ? undefined : { label: 'Change Date' }}
        primary={{
          label: receiveLabel,
          loading: saving,
          // receive reports its own errors and never rejects; a conflict it finds opens its own dialog.
          onClick: async () => {
            if (!confirmOpen) return;
            await receive();
            setConfirmFor(undefined);
          },
        }}
      >
        {mismatch
          ? `The ${lookupSource} says NDC ${displayNdc} is ${packageName}, not ${name}.${
              expired ? ` ${expiredText}` : ''
            }`
          : expiredText}
      </AppDialog>
      {conflict && form.expirationDate ? (
        <ExpirationConflictDialog
          conflict={conflict}
          lotNumber={form.lotNumber.trim()}
          locationName={locationName}
          enteredDate={form.expirationDate.toISODate() ?? ''}
          saving={saving}
          onChoose={(choice) => void receive(choice)}
          onBack={() => setConflictFor(undefined)}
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
