import { otherColors } from '@ehrTheme/colors';
import { Close, ExpandMore, SaveOutlined } from '@mui/icons-material';
import {
  Autocomplete,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  FormHelperText,
  IconButton,
  TextField,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { FC, ReactNode, useState } from 'react';
import { CptCodesInput } from 'src/components/input/CptCodesInput';
import { EmployeeOption, useEmployeeOptions } from 'src/components/input/EmployeeSelectInput';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useInventoryLotsOnHand } from 'src/features/admin/inventory/inventory.queries';
import {
  BlankButton,
  DateTimeBlank,
  PopoverBlank,
  SelectBlank,
  Sentence,
  TextBlank,
} from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { useVaccineCatalog } from 'src/features/visits/in-person/hooks/useImmunization';
import { PROVIDERS_FILTER } from 'src/shared/utils/employeeFilters';
import { BASE_ROUTE_OPTIONS, VACCINE_SITE_OPTIONS } from 'src/shared/utils/options';
import { BASE_UNIT_OPTIONS } from 'utils/lib/fhir/medication-administration';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import {
  ImmunizationOrder,
  InputImmunizationOrderAdministrationDetails,
  InputImmunizationOrderDetails,
} from 'utils/lib/types/data/immunization/types';
import { ImmunizationDiagnosisOption, useImmunizationDiagnosisOptions } from '../hooks/useImmunizationDiagnosisOptions';
import { useTypedNdcLookup } from '../hooks/useTypedNdcLookup';
import {
  administrationSummary,
  DateBlank,
  ImmunizationFormValues,
  isPickedLot,
  manufacturerBlank,
  pickDate,
  pickLot,
  typeLot,
} from './immunizationForm';
import { ImmunizationMenu, immunizationMenuPaperSx } from './ImmunizationMenu';
import { VaccineLotBlank } from './VaccineLotBlank';

export const SAVE_QUICK_PICK_LABEL = 'Save as quick pick';

const UNIT_OPTIONS = BASE_UNIT_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
const ROUTE_OPTIONS = BASE_ROUTE_OPTIONS.map((option) => ({ value: option.code, label: option.name }));
const LOCATION_BLANK_OPTIONS = VACCINE_SITE_OPTIONS.map((option) => ({ value: option.code, label: option.name }));
const SAVED_LOCATION = 'saved';

const toDate = (value: string | undefined): DateTime | null => (value ? DateTime.fromISO(value) : null);

const SENTENCES_SX = {
  display: 'flex',
  flexDirection: 'column',
  borderLeft: 3,
  borderColor: 'primary.main',
  pl: 1.5,
} as const;

export const ImmunizationSectionLabel: FC<{ children: ReactNode; spaced?: boolean }> = ({ children, spaced }) => (
  <Typography
    component="h3"
    sx={{
      fontSize: '12px',
      fontWeight: 500,
      textTransform: 'uppercase',
      color: 'primary.dark',
      ...(spaced && { mt: 1 }),
    }}
  >
    {children}
  </Typography>
);

const RemoveButton: FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <IconButton size="small" aria-label={label} onClick={onClick} sx={{ p: '2px', ml: '2px' }}>
    <Close sx={{ fontSize: 16 }} />
  </IconButton>
);

const OptionSearch = <T,>({
  label,
  options,
  loading,
  getLabel,
  getKey,
  onPick,
  noOptionsText,
}: {
  label: string;
  options: T[] | undefined;
  loading?: boolean;
  getLabel: (option: T) => string;
  getKey: (option: T) => string;
  onPick: (option: T) => void;
  noOptionsText: string;
}): JSX.Element => (
  <Box sx={{ width: 360, pt: 0.5 }}>
    <Autocomplete<T>
      options={options ?? []}
      loading={loading}
      getOptionLabel={getLabel}
      getOptionKey={getKey}
      value={null}
      onChange={(_event, option) => option && onPick(option)}
      openOnFocus
      noOptionsText={noOptionsText}
      renderInput={(params) => (
        <TextField
          {...params}
          size="small"
          placeholder="Type to filter…"
          inputProps={{ ...params.inputProps, 'aria-label': label }}
        />
      )}
    />
  </Box>
);

const LotBlank: FC<{
  values: ImmunizationFormValues;
  onChange: (next: ImmunizationFormValues) => void;
  locationId: string | undefined;
  readOnly: boolean;
  need: boolean | undefined;
}> = ({ values, onChange, locationId, readOnly, need }) => {
  const { data: lots, isLoading } = useInventoryLotsOnHand({
    catalogMedicationId: values.details.medication?.catalogId,
    locationId,
    enabled: !readOnly,
  });
  if (readOnly || isLoading || !lots?.length) {
    return (
      <>
        <TextBlank
          label="lot number"
          value={values.administrationDetails.lot}
          onChange={(lot) => onChange(typeLot(values, lot, []))}
          readOnly={readOnly || isLoading}
          need={need}
          dataTestId={isLoading ? undefined : dataTestIds.vaccineDetailsPage.lotNumber}
        />
        {isLoading && (
          <CircularProgress size={12} aria-label="Loading lots on hand" sx={{ ml: 0.25, verticalAlign: 'middle' }} />
        )}
      </>
    );
  }
  return (
    <VaccineLotBlank
      lots={lots}
      value={values.administrationDetails.lot}
      isPicked={(lot) => isPickedLot(values, lot)}
      need={need}
      onPick={(lot) => onChange(pickLot(values, lot))}
      onType={(lot) => onChange(typeLot(values, lot, lots))}
      dataTestId={dataTestIds.vaccineDetailsPage.lotNumber}
    />
  );
};

interface ImmunizationSentencesProps {
  values: ImmunizationFormValues;
  onChange: (next: ImmunizationFormValues) => void;
  quickPicks?: ImmunizationQuickPickData[];
  quickPicksLoading?: boolean;
  quickPicksUnavailable?: boolean;
  onQuickPick: (quickPick: ImmunizationQuickPickData) => void;
  onSaveQuickPick?: () => void;
  errors: string[];
  readOnly: boolean;
  needAdministration?: boolean;
  collapseAdministration?: boolean;
  locationId?: string;
  savedOrder?: ImmunizationOrder;
  children?: ReactNode;
}

export const ImmunizationSentences: FC<ImmunizationSentencesProps> = ({
  values,
  onChange,
  quickPicks,
  quickPicksLoading,
  quickPicksUnavailable,
  onQuickPick,
  onSaveQuickPick,
  errors,
  readOnly,
  needAdministration,
  collapseAdministration,
  locationId,
  savedOrder,
  children,
}) => {
  const { details, administrationDetails } = values;
  const update = (patch: Partial<InputImmunizationOrderDetails>): void =>
    onChange({ ...values, details: { ...details, ...patch } });
  const updateAdministration = (patch: InputImmunizationOrderAdministrationDetails): void =>
    onChange({ ...values, administrationDetails: { ...administrationDetails, ...patch } });
  const diagnoses = useImmunizationDiagnosisOptions();
  const { data: catalogVaccines, isError: catalogFailed } = useVaccineCatalog();
  const { options: providers, isLoading: providersLoading } = useEmployeeOptions(PROVIDERS_FILTER);
  const orderedByName =
    providers?.find((provider) => provider.id === details.orderedProvider?.id)?.name ?? details.orderedProvider?.name;
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const instructionsShown = instructionsOpen || !!details.instructions;

  const administered = toDate(administrationDetails.administeredDateTime);
  const unfinished = values.unfinishedDates ?? {};
  const pick =
    (blank: DateBlank) =>
    (next: DateTime | null): void =>
      onChange(pickDate(values, blank, next));
  // A site saved before it left the list still reads by its name.
  const savedLocation = details.location;
  const savedUnlisted =
    savedLocation &&
    !VACCINE_SITE_OPTIONS.some(
      (option) => option.code === savedLocation.code && option.name.toLowerCase() === savedLocation.name.toLowerCase()
    );
  const locationOptions = savedUnlisted
    ? [...LOCATION_BLANK_OPTIONS, { value: SAVED_LOCATION, label: savedLocation.name }]
    : LOCATION_BLANK_OPTIONS;
  const manufacturer = manufacturerBlank(values);
  const { ndcMismatch, typeNdc, pickVaccine, pickManufacturerByHand } = useTypedNdcLookup(
    values,
    onChange,
    readOnly,
    savedOrder
  );
  const cptCodes = administrationDetails.cptCodes ?? [];
  const [administrationOpen, setAdministrationOpen] = useState(false);
  if (ndcMismatch && !administrationOpen) setAdministrationOpen(true);
  const administrationShown = !collapseAdministration || administrationOpen;
  const summary = administrationShown ? [] : administrationSummary(values);
  const saveButton = onSaveQuickPick && !readOnly && details.medication?.id && (
    <Button size="small" startIcon={<SaveOutlined />} onClick={onSaveQuickPick} sx={{ alignSelf: 'flex-start' }}>
      {SAVE_QUICK_PICK_LABEL}
    </Button>
  );

  return (
    <Box sx={SENTENCES_SX}>
      <Sentence>
        <Box component="span" sx={{ fontSize: '1.125em' }}>
          <PopoverBlank
            label="immunization"
            title="Immunization"
            // The menu's own field says "Immunization".
            hideTitle
            paperSx={immunizationMenuPaperSx(Boolean(quickPicks))}
            value={details.medication?.name || undefined}
            need
            readOnly={readOnly}
            dataTestId={dataTestIds.orderVaccinePage.vaccine}
          >
            {(close) => (
              <ImmunizationMenu
                quickPicks={quickPicks}
                quickPicksLoading={quickPicksLoading}
                quickPicksUnavailable={quickPicksUnavailable}
                vaccines={catalogVaccines}
                vaccinesFailed={catalogFailed}
                onQuickPick={(quickPick) => {
                  onQuickPick(quickPick);
                  close();
                }}
                onVaccine={(medication) => {
                  pickVaccine(medication);
                  close();
                }}
              />
            )}
          </PopoverBlank>
        </Box>{' '}
        for{' '}
        <PopoverBlank
          label={details.associatedDx ? 'diagnosis' : 'add diagnosis'}
          title="Associated Dx"
          value={details.associatedDx?.display}
          readOnly={readOnly}
          dataTestId={dataTestIds.orderVaccinePage.associatedDx}
        >
          {(close) => (
            <OptionSearch<ImmunizationDiagnosisOption>
              label="Associated Dx"
              options={diagnoses}
              getLabel={(option) => option.display}
              getKey={(option) => option.resourceId}
              onPick={(associatedDx) => {
                update({ associatedDx });
                close();
              }}
              noOptionsText="No diagnoses on this visit"
            />
          )}
        </PopoverBlank>
        {details.associatedDx && !readOnly && (
          <RemoveButton label="Remove diagnosis" onClick={() => update({ associatedDx: undefined })} />
        )}
        .
      </Sentence>

      <Sentence>
        Give{' '}
        <TextBlank
          label="dose"
          kind="number"
          value={details.dose}
          onChange={(dose) => update({ dose })}
          readOnly={readOnly}
          need
          min={0}
          step={0.001}
          dataTestId={dataTestIds.orderVaccinePage.dose}
        />{' '}
        <SelectBlank
          label="units"
          title="Units"
          options={UNIT_OPTIONS}
          value={details.units || undefined}
          onChange={(units) => update({ units: units ?? '' })}
          readOnly={readOnly}
          need
          dataTestId={dataTestIds.orderVaccinePage.units}
        />{' '}
        via{' '}
        <SelectBlank
          label="route"
          title="Route"
          options={ROUTE_OPTIONS}
          value={details.route || undefined}
          onChange={(route) => update({ route: route ?? '' })}
          readOnly={readOnly}
          clearable
          dataTestId={dataTestIds.orderVaccinePage.route}
        />{' '}
        in the{' '}
        <SelectBlank
          label="location"
          title="Location"
          options={locationOptions}
          value={savedUnlisted ? SAVED_LOCATION : details.location?.code}
          onChange={(value) =>
            update({
              location:
                value === SAVED_LOCATION
                  ? details.location
                  : VACCINE_SITE_OPTIONS.find((option) => option.code === value),
            })
          }
          readOnly={readOnly}
          clearable
          dataTestId={dataTestIds.orderVaccinePage.location}
        />
        .
      </Sentence>

      <Sentence>
        Ordered by{' '}
        <PopoverBlank
          label="ordered by"
          title="Ordered by"
          value={orderedByName || undefined}
          need
          readOnly={readOnly}
          dataTestId={dataTestIds.orderVaccinePage.orderedBy}
        >
          {(close) => (
            <OptionSearch<EmployeeOption>
              label="Ordered by"
              options={providers}
              loading={providersLoading}
              getLabel={(option) => option.name}
              getKey={(option) => option.id}
              onPick={(orderedProvider) => {
                update({ orderedProvider });
                close();
              }}
              noOptionsText="No providers found"
            />
          )}
        </PopoverBlank>
        .
        {!instructionsShown && !readOnly && (
          <>
            {' '}
            <BlankButton label="+ instructions" ghost readOnly={readOnly} onClick={() => setInstructionsOpen(true)} />
          </>
        )}
      </Sentence>

      {instructionsShown && (
        <Sentence>
          Instructions:{' '}
          <TextBlank
            label="instructions"
            width="480px"
            multiline
            value={details.instructions}
            onChange={(instructions) => update({ instructions })}
            readOnly={readOnly}
            dataTestId={dataTestIds.orderVaccinePage.instructions}
          />
          {!readOnly && (
            <RemoveButton
              label="Remove instructions"
              onClick={() => {
                setInstructionsOpen(false);
                update({ instructions: '' });
              }}
            />
          )}
        </Sentence>
      )}

      <ImmunizationSectionLabel spaced>
        {collapseAdministration ? (
          <ButtonBase
            aria-expanded={administrationShown}
            onClick={() => setAdministrationOpen(Boolean(ndcMismatch) || !administrationShown)}
            sx={{ font: 'inherit', color: 'inherit', textTransform: 'inherit', gap: '2px', borderRadius: 0.5 }}
            data-testid={dataTestIds.orderVaccinePage.administrationToggle}
          >
            <ExpandMore
              sx={{
                fontSize: 18,
                color: 'text.secondary',
                transform: administrationShown ? undefined : 'rotate(-90deg)',
              }}
            />
            Administration
          </ButtonBase>
        ) : (
          'Administration'
        )}
      </ImmunizationSectionLabel>
      {summary.length > 0 && (
        <Typography
          variant="body2"
          color="text.secondary"
          data-testid={dataTestIds.orderVaccinePage.administrationSummary}
        >
          {summary.join(' · ')}
        </Typography>
      )}
      {administrationShown && (
        <>
          <Sentence>
            Given on{' '}
            <DateTimeBlank
              kind="date"
              label="date"
              value={unfinished.givenDate ?? administered}
              onChange={pick('givenDate')}
              readOnly={readOnly}
              need={needAdministration}
              dataTestId={dataTestIds.vaccineDetailsPage.administeredDate}
            />{' '}
            at{' '}
            <DateTimeBlank
              kind="time"
              label="time"
              value={unfinished.givenTime ?? administered}
              onChange={pick('givenTime')}
              readOnly={readOnly}
              need={needAdministration}
              dataTestId={dataTestIds.vaccineDetailsPage.administeredTime}
            />
            .
          </Sentence>
          <Sentence>
            Lot{' '}
            <LotBlank
              values={values}
              onChange={onChange}
              locationId={locationId}
              readOnly={readOnly}
              need={needAdministration}
            />
            , expires{' '}
            <DateTimeBlank
              kind="date"
              label="exp. date"
              value={unfinished.expDate ?? toDate(administrationDetails.expDate)}
              onChange={pick('expDate')}
              readOnly={readOnly}
              need={needAdministration}
              dataTestId={dataTestIds.vaccineDetailsPage.expiredDate}
            />
            , NDC{' '}
            <TextBlank
              label="NDC code"
              value={administrationDetails.ndc}
              onChange={typeNdc}
              readOnly={readOnly}
              need={needAdministration}
              dataTestId={dataTestIds.vaccineDetailsPage.ndcCode}
            />
            .
          </Sentence>
          {ndcMismatch && (
            <Typography
              variant="body2"
              role="status"
              sx={{ color: otherColors.warningText }}
              data-testid={dataTestIds.vaccineDetailsPage.ndcMismatch}
            >
              {ndcMismatch}
            </Typography>
          )}
          <Sentence>
            Manufacturer{' '}
            <SelectBlank
              label="manufacturer"
              title="Manufacturer"
              options={manufacturer.options}
              value={manufacturer.value}
              onChange={pickManufacturerByHand}
              readOnly={readOnly}
              need={needAdministration}
              clearable
              verbatim
              reportRepick
              dataTestId={dataTestIds.orderVaccinePage.manufacturer}
            />
            {/* "Merck and Co., Inc." already ends the sentence. */}
            {manufacturer.label?.endsWith('.') ? null : '.'}
          </Sentence>
          <Sentence>
            VIS given to the patient on{' '}
            <DateTimeBlank
              kind="date"
              label="VIS date"
              value={unfinished.visGivenDate ?? toDate(administrationDetails.visGivenDate)}
              onChange={pick('visGivenDate')}
              readOnly={readOnly}
              need={needAdministration}
              dataTestId={dataTestIds.vaccineDetailsPage.visGivenDate}
            />
            .
          </Sentence>
          <Sentence>
            CPT codes:{' '}
            <PopoverBlank
              label="CPT codes"
              title="CPT codes"
              value={cptCodes.map((cptCode) => cptCode.code).join(', ') || undefined}
              readOnly={readOnly}
              dataTestId={dataTestIds.vaccineDetailsPage.cptCode}
            >
              {() => (
                <Box sx={{ width: 360, pt: 0.5 }}>
                  <CptCodesInput
                    cptCodes={cptCodes}
                    onChange={(codes) => updateAdministration({ cptCodes: codes })}
                    isEditable={!readOnly}
                  />
                </Box>
              )}
            </PopoverBlank>
            .
          </Sentence>
        </>
      )}

      {children}

      {saveButton}

      {errors.length > 0 && (
        <FormHelperText error role="alert" sx={{ mt: 0.5 }}>
          {errors.join('. ')}.
        </FormHelperText>
      )}
    </Box>
  );
};
