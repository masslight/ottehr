import { Close } from '@mui/icons-material';
import {
  Alert,
  AlertColor,
  Autocomplete,
  Box,
  Checkbox,
  FormControlLabel,
  FormHelperText,
  IconButton,
  Link,
  Snackbar,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { FC, KeyboardEvent, MouseEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import ReportIssueDialog from 'src/components/dialogs/ReportIssueDialog';
import { useIcd10SearchInput } from 'src/features/admin/patient-education/useIcd10SearchInput';
import { useApiClients } from 'src/hooks/useAppClients';
import { useDebounce } from 'src/shared/hooks/useDebounce';
import {
  doseUnitLabel,
  PRESCRIPTION_FREQUENCIES,
  PRESCRIPTION_ROUTES,
  prescriptionDoseUnit,
  prescriptionFrequency,
  PrescriptionRoute,
  PrescriptionStep,
  prescriptionVerb,
} from 'utils/lib/helpers/medications/prescription-suggestions';
import { MedicationSearchDrug } from 'utils/lib/types/api/erx-search.types';
import { IcdSearchResponse } from 'utils/lib/types/api/icd-search/icd-search.types';
import {
  COMPOUND_DOSAGE_FORMS,
  COMPOUND_STRENGTH_UNITS,
  CompoundDosageForm,
  QUANTITY_UNITS,
  QuantityUnit,
} from 'utils/lib/types/api/order-prescription.types';
import { useSearchMedications } from '../../../shared/hooks/useErxSearch';
import { useAppointmentData } from '../../../shared/stores/appointment/appointment.store';
import {
  BlankButton,
  BlankOption,
  PopoverBlank,
  SelectBlank,
  Sentence,
  TextBlank,
} from '../procedures/narrative/InlineBlanks';
import { DoseInfoHover, DoseWarningBoxes } from './DoseNotes';
import {
  COMPOUND_NAME_MAX,
  CompoundIngredientLine,
  CompoundIngredientUnit,
  CompoundLine,
  DoseNote,
  emptyCompoundIngredient,
  emptyPrescriptionStep,
  lineMissingDoseUnit,
  pickedStrength,
  PrescriptionLine,
  productOf,
  scheduleLabel,
  unitLabel,
  withCompound,
  withDirections,
  withDrug,
  withoutCompound,
  withProduct,
} from './prescriptionLines';
const SUBSTITUTION_OPTIONS = [
  { value: 'allowed', label: 'allowed' },
  { value: 'not allowed', label: 'not allowed (dispense as written)' },
];

const SEARCH_UNAVAILABLE = 'Medication search is unavailable.';

/** Under the dose sentence while the blanks write a dose with no unit ("Take 5 by mouth…"). */
export const NO_DOSE_UNIT_WARNING = 'No dose unit for this medication: add the unit to the directions.';

/** The small "×" after a part of the sentence that takes it away. */
const RemoveButton: FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <IconButton size="small" aria-label={label} onClick={onClick} sx={{ p: '2px', ml: '2px' }}>
    <Close sx={{ fontSize: 16 }} />
  </IconButton>
);

/** A failed search's way to tell the development team: the visit's own Report Issue dialog. */
const ReportSearchIssue: FC = () => {
  const { oystehr } = useApiClients();
  const { patient, appointment, encounter, location } = useAppointmentData();
  const [open, setOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string>();
  const [toastType, setToastType] = useState<AlertColor>();
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  return (
    <>
      <FormHelperText error>
        {SEARCH_UNAVAILABLE}{' '}
        {encounter && (
          <Link component="button" type="button" onClick={() => setOpen(true)}>
            Report an issue
          </Link>
        )}
      </FormHelperText>
      {encounter && (
        <ReportIssueDialog
          open={open}
          handleClose={() => setOpen(false)}
          oystehr={oystehr}
          patient={patient}
          appointment={appointment}
          encounter={encounter}
          locationId={location?.id}
          setToastMessage={setToastMessage}
          setToastType={setToastType}
          setSnackbarOpen={setSnackbarOpen}
        />
      )}
      <Snackbar open={snackbarOpen} autoHideDuration={6000} onClose={() => setSnackbarOpen(false)}>
        <Alert severity={toastType} onClose={() => setSnackbarOpen(false)}>
          {toastMessage}
        </Alert>
      </Snackbar>
    </>
  );
};

/** The search's offer to take what was typed as it is, when nothing matches. */
interface TypedPick {
  typed: string;
}

/** The drug search, as a compound ingredient's blank opens it. A compound ingredient's
 * search starts with `initialQuery` and, with `onTyped`, offers the text typed when nothing matches. */
export const MedicationSearch: FC<{
  onPick: (drug: MedicationSearchDrug) => void;
  width?: number | string;
  initialQuery?: string;
  onTyped?: (text: string) => void;
}> = ({ onPick, width = 360, initialQuery = '', onTyped }) => {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  // The autocomplete empties its text on opening (it has no value): the initial query stays until something is typed.
  const keepInitial = useRef(initialQuery !== '');
  const { debounce } = useDebounce(300);
  const { data: drugs = [], isFetching, isError } = useSearchMedications(debouncedQuery);
  const typed = query.trim();
  const offerTyped =
    onTyped && typed.length >= 2 && !isFetching && !isError && debouncedQuery === query && drugs.length === 0;
  return (
    <Box sx={{ width, pt: 0.5 }}>
      <Autocomplete<MedicationSearchDrug | TypedPick>
        options={offerTyped ? [{ typed }] : drugs}
        loading={isFetching}
        filterOptions={(options) => options}
        getOptionLabel={(option) => ('typed' in option ? `use '${option.typed}' as typed ingredient` : option.name)}
        inputValue={query}
        onInputChange={(_event, value, reason) => {
          if (reason === 'reset' && keepInitial.current) return;
          keepInitial.current = false;
          setQuery(value);
          debounce(() => setDebouncedQuery(value));
        }}
        openOnFocus={initialQuery !== ''}
        value={null}
        onChange={(_event, option) => {
          if (!option) return;
          if ('typed' in option) onTyped?.(option.typed);
          else onPick(option);
        }}
        noOptionsText={
          query.trim().length < 2
            ? 'Type to search medications'
            : isError
            ? SEARCH_UNAVAILABLE
            : 'Nothing found for this search criteria'
        }
        renderInput={(params) => <TextField {...params} size="small" label="Medication" />}
      />
      {isError && <ReportSearchIssue />}
    </Box>
  );
};

interface DiagnosisOption {
  code: string;
  display: string;
  group: 'Visit diagnoses' | 'Search results';
}

/** The visit's diagnoses first (filtered by what's typed), then ICD-10 search results not already among them. */
const DiagnosisSearch: FC<{
  visitDiagnoses: IcdSearchResponse['codes'];
  onPick: (diagnosis: { code: string; display: string }) => void;
}> = ({ visitDiagnoses, onPick }) => {
  const { inputValue: search, setInputValue: setSearch, options: searchResults, isFetching } = useIcd10SearchInput();
  const query = search.trim().toLowerCase();
  const options: DiagnosisOption[] = [
    ...visitDiagnoses
      .filter(
        (diagnosis, i) =>
          visitDiagnoses.findIndex((other) => other.code === diagnosis.code) === i &&
          `${diagnosis.code} ${diagnosis.display}`.toLowerCase().includes(query)
      )
      .map((diagnosis) => ({ code: diagnosis.code, display: diagnosis.display, group: 'Visit diagnoses' as const })),
    ...(query
      ? searchResults
          .filter((result) => !visitDiagnoses.some((diagnosis) => diagnosis.code === result.code))
          .map((result) => ({ code: result.code, display: result.display, group: 'Search results' as const }))
      : []),
  ];
  return (
    <Box sx={{ width: 360, pt: 0.5 }}>
      <Autocomplete<DiagnosisOption>
        options={options}
        loading={isFetching}
        filterOptions={(items) => items}
        groupBy={(option) => option.group}
        getOptionLabel={(option) => `${option.code} - ${option.display}`}
        inputValue={search}
        onInputChange={(_event, value, reason) => {
          if (reason === 'input' || reason === 'clear') setSearch(reason === 'input' ? value : '');
        }}
        value={null}
        onChange={(_event, option) => option && onPick({ code: option.code, display: option.display })}
        openOnFocus
        noOptionsText={search ? 'No diagnoses found' : 'Start typing to search for a diagnosis'}
        renderInput={(params) => (
          <TextField
            {...params}
            size="small"
            label="Diagnosis"
            placeholder="Select a visit diagnosis or type to search"
          />
        )}
      />
    </Box>
  );
};

/** A pick in the line's medication menu. */
type MedicationMenuPick =
  | { kind: 'drug'; drug: MedicationSearchDrug }
  // Starts a compound: with the search's first drug when there are results, else with what's typed.
  | { kind: 'compound'; drug?: MedicationSearchDrug };

/** How a compound's first ingredient starts: a drug picked from the menu, or a search for the text typed. */
type CompoundStart = { drug?: MedicationSearchDrug; search?: string };

const MENU_HEADING_SX = { display: 'block', px: 2, pt: 1, pb: 0.5, fontWeight: 700, color: 'text.secondary' };
const MENU_LIST_SX = { listStyle: 'none', m: 0, p: 0 };

const MenuHeading: FC<{ id: string; children: ReactNode }> = ({ id, children }) => (
  <Typography id={id} variant="caption" sx={MENU_HEADING_SX}>
    {children}
  </Typography>
);

const MenuMessage: FC<{ children: ReactNode }> = ({ children }) => (
  <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
    {children}
  </Typography>
);

/** The line's medication menu: the medication search's results, then "+ compound", following what's typed. Focus
 * stays in the field: Up/Down move through the rows, Enter picks. */
const MedicationMenu: FC<{
  onDrug: (drug: MedicationSearchDrug) => void;
  onCompound: (start: CompoundStart) => void;
}> = ({ onDrug, onCompound }) => {
  const id = useId();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const { debounce } = useDebounce(300);
  const { data: drugs, isFetching, isError } = useSearchMedications(debouncedQuery);
  // The search needs two characters. It runs from the first keystroke until the search for what's typed returns:
  // the debounce's wait too, which would otherwise show the last search's answer (or none) as this one's.
  const searched = query.trim().length >= 2;
  const searching = searched && (isFetching || debouncedQuery !== query);
  const medicationPicks: MedicationMenuPick[] =
    searched && !searching ? (drugs ?? []).map((drug) => ({ kind: 'drug', drug })) : [];
  // "+ compound" follows the results, or the message when there are none; not while searching or after a failure.
  const compoundPick: MedicationMenuPick | undefined =
    !searched || (!searching && !isError)
      ? { kind: 'compound', drug: medicationPicks.length ? drugs?.[0] : undefined }
      : undefined;
  const rows = [...medicationPicks, ...(compoundPick ? [compoundPick] : [])];
  const [active, setActive] = useState<number>();
  // A highlight the list no longer reaches is none.
  const highlighted = active !== undefined && rows[active] ? active : undefined;
  const optionId = (row: number): string => `${id}-option-${row}`;
  const activeId = highlighted !== undefined ? optionId(highlighted) : undefined;
  // A row the keyboard moves to is scrolled into view within the list only. Never on hover: scrolling to a
  // half-shown hovered row moved the rows under the pointer, which hovered the next one, and so on (scrollIntoView
  // also scrolled the popup itself).
  const keyboardMoved = useRef(false);
  useEffect(() => {
    const row = activeId ? document.getElementById(activeId) : null;
    const column = row?.closest<HTMLElement>('[data-menu-column]');
    if (!row || !column || !keyboardMoved.current) return;
    keyboardMoved.current = false;
    const bottom = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < column.scrollTop) column.scrollTop = row.offsetTop;
    else if (bottom > column.scrollTop + column.clientHeight) column.scrollTop = bottom - column.clientHeight;
  }, [activeId]);

  const choose = (pick: MedicationMenuPick): void => {
    if (pick.kind === 'compound') onCompound(pick.drug ? { drug: pick.drug } : { search: query.trim() });
    else onDrug(pick.drug);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const count = rows.length;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!count) return;
      event.preventDefault();
      keyboardMoved.current = true;
      setActive(highlighted !== undefined ? (highlighted + step + count) % count : step > 0 ? 0 : count - 1);
    } else if (event.key === 'Enter' && highlighted !== undefined) {
      event.preventDefault();
      choose(rows[highlighted]);
    }
  };

  /** A row of the list; "+ compound" after a message sits in its text as a link. */
  const option = (pick: MedicationMenuPick, row: number, inText = false): ReactNode => {
    const isActive = highlighted === row;
    return (
      <Box
        component={inText ? 'span' : 'li'}
        key={optionId(row)}
        id={optionId(row)}
        role="option"
        aria-selected={isActive}
        // The field keeps focus.
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        onMouseMove={() => {
          keyboardMoved.current = false;
          if (!isActive) setActive(row);
        }}
        onClick={() => choose(pick)}
        sx={{
          ...(inText ? {} : { px: 2, py: 0.75 }),
          ...(pick.kind === 'compound' ? { color: 'primary.main', fontWeight: 500 } : {}),
          cursor: 'pointer',
          bgcolor: isActive ? 'action.hover' : undefined,
        }}
      >
        {pick.kind === 'drug'
          ? pick.drug.name
          : pick.drug
          ? `+ compound starting with ${pick.drug.name}`
          : '+ compound'}
      </Box>
    );
  };

  // The list scrolls on its own (the rows' offsets measured from it). A fixed height, not a maximum: one following
  // the rows resized the popup as typing emptied and refilled the list.
  const columnSx = {
    position: 'relative',
    height: 180,
    [theme.breakpoints.up('sm')]: { height: 300 },
    overflowY: 'auto',
  };
  return (
    <Box sx={{ pt: 0.5 }}>
      <TextField
        size="small"
        fullWidth
        label="Medication"
        placeholder="Type to search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(undefined);
          debounce(() => setDebouncedQuery(event.target.value));
        }}
        onKeyDown={onKeyDown}
        inputProps={{
          role: 'combobox',
          autoComplete: 'off',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': `${id}-medications`,
          'aria-activedescendant': activeId,
        }}
      />
      <Box data-menu-column sx={{ ...columnSx, mt: 1 }}>
        <MenuHeading id={`${id}-medications-heading`}>Medications</MenuHeading>
        <Box
          component="ul"
          id={`${id}-medications`}
          role="listbox"
          aria-labelledby={`${id}-medications-heading`}
          sx={MENU_LIST_SX}
        >
          {medicationPicks.map((pick, row) => option(pick, row))}
          {compoundPick &&
            (medicationPicks.length ? (
              option(compoundPick, medicationPicks.length)
            ) : (
              // In the listbox, so the link is one of its options.
              <li role="presentation">
                <MenuMessage>
                  {searched ? 'Nothing found for this search criteria · ' : 'Type to search medications or '}
                  {option(compoundPick, 0, true)}
                </MenuMessage>
              </li>
            ))}
        </Box>
        {searching ? (
          <MenuMessage>Searching medications…</MenuMessage>
        ) : (
          searched &&
          isError && (
            <Box sx={{ px: 2 }}>
              <ReportSearchIssue />
            </Box>
          )
        )}
      </Box>
    </Box>
  );
};

/** The medication blank's popup, within the screen. */
const MEDICATION_MENU_PAPER_SX = {
  width: 'min(400px, calc(100vw - 32px))',
  maxWidth: 'min(400px, calc(100vw - 32px))',
  maxHeight: 'min(440px, calc(100dvh - 32px))',
};

/** A drug's strengths, each a controlled drug's tagged with its schedule ("C-II") under it. */
const strengthOptions = (drug: MedicationSearchDrug): BlankOption[] =>
  drug.strengths.map((option) => ({
    value: option.strength,
    label: option.strength,
    secondary: scheduleLabel(option),
  }));

/** A compound ingredient's units: an amount, a strength in the finished product, or the base (one per compound). */
const compoundUnitOptions = (value: string, offerBase: boolean): BlankOption[] => [
  // The short groups first, ahead of the long list of amounts.
  ...COMPOUND_STRENGTH_UNITS.map((unit) => ({ value: unit, label: unit, group: 'Strength in the finished product' })),
  ...(offerBase ? [{ value: 'base', label: 'base', secondary: 'Fills to the dispense amount', group: 'Other' }] : []),
  ...QUANTITY_UNITS.map((unit) => ({ value: unit, label: unitLabel(unit, value), group: 'Amount' })),
];

/** One ingredient of a compound: the drug and its strength from the search (or text typed in), then a number and
 * its unit. The base has no number. */
const CompoundIngredientSentence: FC<{
  ingredient: CompoundIngredientLine;
  n: number;
  /** No other ingredient is the base. */
  offerBase: boolean;
  onChange: (next: CompoundIngredientLine) => void;
  onRemove: () => void;
  readOnly: boolean;
}> = ({ ingredient, n, offerBase, onChange, onRemove, readOnly }) => {
  const update = (patch: Partial<CompoundIngredientLine>): void => onChange({ ...ingredient, ...patch });
  const { drug } = ingredient;
  const strength = drug?.strengths.find((option) => option.ndcs[0] === ingredient.product?.ndc);
  return (
    <Sentence onRemove={readOnly ? undefined : onRemove} removeLabel={`Remove ingredient ${n}`}>
      <Box component="span" sx={{ color: 'text.disabled' }}>
        {n}
      </Box>{' '}
      <PopoverBlank
        label={`ingredient ${n}`}
        title="Ingredient"
        // The search's own field says "Medication".
        hideTitle
        value={drug?.name ?? ingredient.product?.description ?? ingredient.typed}
        need
        readOnly={readOnly}
      >
        {(close) => (
          <MedicationSearch
            initialQuery={ingredient.search}
            onPick={(next) => {
              update({ drug: next, product: null, typed: undefined, notControlled: false });
              close();
            }}
            onTyped={(typed) => {
              update({ drug: null, product: null, typed, notControlled: false });
              close();
            }}
          />
        )}
      </PopoverBlank>{' '}
      {drug && (
        <>
          <SelectBlank
            label={`ingredient ${n} strength`}
            title="Strength"
            verbatim
            options={strengthOptions(drug)}
            value={strength?.strength}
            onChange={(value) => {
              const next = drug.strengths.find((option) => option.strength === value);
              if (next) update({ product: productOf(drug, next) });
            }}
            readOnly={readOnly}
            need
          />{' '}
        </>
      )}
      {ingredient.unit !== 'base' && (
        <>
          <TextBlank
            label={`ingredient ${n} amount`}
            kind="number"
            value={ingredient.value}
            onChange={(value) => update({ value })}
            readOnly={readOnly}
            need
            min={0}
            step={0.001}
            maxDecimals={3}
          />{' '}
        </>
      )}
      <SelectBlank
        label={`ingredient ${n} unit`}
        title="Unit"
        options={compoundUnitOptions(ingredient.value, offerBase)}
        value={ingredient.unit || undefined}
        onChange={(value) =>
          update({
            unit: (value as CompoundIngredientUnit | undefined) ?? '',
            ...(value === 'base' ? { value: '' } : {}),
          })
        }
        readOnly={readOnly}
        need
      />
      {ingredient.typed !== undefined && (
        <>
          {' '}
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={ingredient.notControlled}
                onChange={(event) => update({ notControlled: event.target.checked })}
              />
            }
            label="This is not a controlled substance"
            disabled={readOnly}
            sx={{ mx: 0, '& .MuiFormControlLabel-label': { fontSize: 'inherit' } }}
          />
        </>
      )}
    </Sentence>
  );
};

interface PrescriptionSentencesProps {
  line: PrescriptionLine;
  index: number;
  onChange: (next: PrescriptionLine) => void;
  /** Absent for the only line: there is always one prescription to fill. */
  onRemove?: () => void;
  /** The chart's diagnoses, listed first in the line's diagnosis search. */
  visitDiagnoses: IcdSearchResponse['codes'];
  /** Shown once a send has been tried. */
  errors: string[];
  readOnly: boolean;
}

/** A compound's ingredient sentences and "+ ingredient". */
export const CompoundIngredientSentences: FC<{
  compound: CompoundLine;
  onChange: (patch: Partial<CompoundLine>) => void;
  readOnly: boolean;
}> = ({ compound, onChange, readOnly }) => (
  <>
    {compound.ingredients.map((ingredient, i) => (
      <CompoundIngredientSentence
        key={ingredient.key}
        ingredient={ingredient}
        n={i + 1}
        offerBase={!compound.ingredients.some((other, j) => j !== i && other.unit === 'base')}
        onChange={(next) =>
          onChange({ ingredients: compound.ingredients.map((other) => (other.key === next.key ? next : other)) })
        }
        onRemove={() => onChange({ ingredients: compound.ingredients.filter((other) => other.key !== ingredient.key) })}
        readOnly={readOnly}
      />
    ))}
    {!readOnly && (
      <Sentence>
        <BlankButton
          label="+ ingredient"
          ghost
          readOnly={readOnly}
          onClick={() => onChange({ ingredients: [...compound.ingredients, emptyCompoundIngredient()] })}
        />
      </Sentence>
    )}
  </>
);

/** One prescription as sentences: what, for what, how to take it, how much, and whether it may be substituted. */
/** The directions' verb said of the patient, on screen only ("Patient takes", "Patient applies"); the sig sent keeps
 * the imperative. */
const patientVerb = (route: PrescriptionLine['route']): string => {
  const verb = prescriptionVerb(route).toLowerCase();
  return `Patient ${verb.endsWith('y') ? `${verb.slice(0, -1)}ies` : `${verb}s`}`;
};

export const PrescriptionSentences: FC<PrescriptionSentencesProps> = ({
  line,
  index,
  onChange,
  onRemove,
  visitDiagnoses,
  errors,
  readOnly,
}) => {
  const update = (patch: Partial<PrescriptionLine>): void => onChange({ ...line, ...patch });
  const { compound } = line;
  const updateCompound = (patch: Partial<CompoundLine>): void => {
    if (compound) update({ compound: { ...compound, ...patch } });
  };
  const description = line.medication?.description;
  const strength = pickedStrength(line);
  const doseUnit = prescriptionDoseUnit(line.medication);
  // The instructions blank is offered as a link, like "+ urgent", and stays once opened or written in.
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const instructionsShown = instructionsOpen || line.instructions !== '';
  const setSteps = (steps: PrescriptionStep[]): void => onChange(withDirections(line, { steps }));

  /** Shown while the step's dose is as a strength change re-measured it: an ⓘ with how far it lands from the mg. */
  const doseInfo = (step: PrescriptionStep, at: string, doseNote: DoseNote | undefined): ReactNode =>
    doseNote &&
    doseNote.dose === step.dose && (
      <DoseInfoHover label={`${at}dose re-measured`} lines={[doseNote.text]} testId={`${at}dose-note`} />
    );

  /** The dose, frequency and duration blanks of one step; `at` names the step in later steps' labels, and the
   * route blank sits between the first step's dose and frequency. */
  const stepBlanks = (
    step: PrescriptionStep,
    at: string,
    onStep: (patch: Partial<PrescriptionStep>) => void,
    doseNote: DoseNote | undefined,
    route?: ReactNode
  ): ReactNode => (
    <>
      {/* A product with no dose unit (a cream) has no dose blank, so no bare number is typed; one already there keeps
        it, to clear it (decision 203). */}
      {(doseUnit || step.dose.trim()) && (
        <TextBlank
          label={`${at}dose`}
          kind="number"
          value={step.dose}
          onChange={(dose) => onStep({ dose })}
          readOnly={readOnly}
          min={0}
          step={0.5}
        />
      )}
      {doseUnit && ` ${doseUnitLabel(doseUnit, Number(step.dose) || undefined)}`}
      {/* A later step's ⓘ follows its dose; the first step's leads its sentence. */}
      {at !== '' && doseInfo(step, at, doseNote)} {route}
      <SelectBlank
        label={`${at}frequency`}
        title="Frequency"
        options={Object.keys(PRESCRIPTION_FREQUENCIES)}
        value={step.frequency || undefined}
        onChange={(value) => onStep({ frequency: value ?? '' })}
        readOnly={readOnly}
      />{' '}
      {/* A single dose has no days. */}
      {!prescriptionFrequency(step.frequency)?.singleDose && (
        <>
          for{' '}
          <TextBlank
            label={`${at}duration`}
            placeholder="days"
            kind="number"
            value={step.durationDays}
            onChange={(durationDays) => onStep({ durationDays })}
            readOnly={readOnly}
            min={1}
          />{' '}
          {Number(step.durationDays) === 1 ? 'day' : 'days'}
        </>
      )}
    </>
  );

  /** What ends the last step's sentence: the instructions once wanted, then the "+ then" and "+ instructions" links. */
  const courseEnd = (
    <>
      {instructionsShown ? (
        <>
          ,{' '}
          <TextBlank
            label="instructions"
            value={line.instructions}
            onChange={(instructions) => onChange(withDirections(line, { instructions }))}
            readOnly={readOnly}
          />
          .
          {!readOnly && (
            <RemoveButton
              label="Remove instructions"
              onClick={() => {
                setInstructionsOpen(false);
                onChange(withDirections(line, { instructions: '' }));
              }}
            />
          )}
        </>
      ) : (
        '.'
      )}
      {!readOnly && (
        <>
          {' '}
          <BlankButton
            label="+ then"
            ghost
            readOnly={readOnly}
            onClick={() => setSteps([...line.steps, emptyPrescriptionStep()])}
          />
          {!instructionsShown && (
            <>
              {' '}
              <BlankButton label="+ instructions" ghost readOnly={readOnly} onClick={() => setInstructionsOpen(true)} />
            </>
          )}
        </>
      )}
    </>
  );

  const directionsSentence = (
    <Sentence>
      Directions:{' '}
      <TextBlank
        label="directions"
        width="480px"
        multiline
        value={line.patientInstructions}
        onChange={(patientInstructions) => update({ patientInstructions })}
        readOnly={readOnly}
        need
      />
    </Sentence>
  );

  // A compound's ingredients, then its directions, typed: the dose blanks go by a product.
  const compoundSentences = compound && (
    <>
      <CompoundIngredientSentences compound={compound} onChange={updateCompound} readOnly={readOnly} />
      {directionsSentence}
    </>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {/* A blue bar down the prescription's left edge sets each prescription apart; its sentences sit line under line,
          single spaced. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', borderLeft: 3, borderColor: 'primary.main', pl: 1.5 }}>
        {/* The line starts with its medication: the bar marks where each prescription starts, so it isn't numbered. */}
        <Sentence onRemove={onRemove} removeLabel={`Remove prescription ${index + 1}`}>
          {/* The drug and its strength (or the compound's name) read a little larger than the rest of the line. */}
          <Box component="span" sx={{ fontSize: '1.125em' }}>
            {compound ? (
              <>
                Compound:{' '}
                <TextBlank
                  label="compound name"
                  value={compound.name}
                  onChange={(name) => updateCompound({ name })}
                  readOnly={readOnly}
                  need
                />
                {!readOnly && (
                  <Box component="span" sx={{ color: 'text.secondary', fontSize: '0.75em', ml: 0.5 }}>
                    {compound.name.length}/{COMPOUND_NAME_MAX}
                  </Box>
                )}{' '}
                as{' '}
                <SelectBlank
                  label="form"
                  title="Dosage form"
                  options={COMPOUND_DOSAGE_FORMS}
                  value={compound.dosageForm || undefined}
                  onChange={(value) => updateCompound({ dosageForm: (value as CompoundDosageForm | undefined) ?? '' })}
                  readOnly={readOnly}
                  need
                />
                {!readOnly && (
                  <>
                    <RemoveButton label="Remove compound" onClick={() => onChange(withoutCompound(line))} />
                  </>
                )}
              </>
            ) : (
              <PopoverBlank
                label="medication"
                title="Medication"
                // The menu's own field says "Medication".
                hideTitle
                paperSx={MEDICATION_MENU_PAPER_SX}
                value={line.drug?.name ?? description}
                need
                readOnly={readOnly}
              >
                {(close) => (
                  <MedicationMenu
                    onDrug={(drug) => {
                      onChange(withDrug(line, drug));
                      close();
                    }}
                    onCompound={(start) => {
                      onChange(withCompound(line, start));
                      close();
                    }}
                  />
                )}
              </PopoverBlank>
            )}{' '}
            {line.drug && (
              <>
                <SelectBlank
                  label="strength"
                  title="Strength"
                  // A product name ("250 mg/5ml Susp"), shown as the list spells it rather than lower-cased for prose.
                  verbatim
                  options={strengthOptions(line.drug)}
                  value={strength?.strength}
                  onChange={(value) => {
                    const next = line.drug?.strengths.find((option) => option.strength === value);
                    if (line.drug && next) onChange(withProduct(line, line.drug, next));
                  }}
                  readOnly={readOnly}
                  need
                />
              </>
            )}
          </Box>{' '}
          for {/* A chosen diagnosis stays a blank: clicking it searches again to swap it. */}
          <PopoverBlank
            label={line.diagnosis ? 'diagnosis' : 'add diagnosis'}
            title="Diagnosis"
            // The search's own field says "Diagnosis".
            hideTitle
            value={line.diagnosis ? `${line.diagnosis.display} ${line.diagnosis.code}` : undefined}
            readOnly={readOnly}
          >
            {(close) => (
              <DiagnosisSearch
                visitDiagnoses={visitDiagnoses}
                onPick={(diagnosis) => {
                  update({ diagnosis });
                  close();
                }}
              />
            )}
          </PopoverBlank>
          {line.diagnosis && !readOnly && (
            <RemoveButton label={`Remove ${line.diagnosis.code}`} onClick={() => update({ diagnosis: null })} />
          )}
          .
        </Sentence>

        {/* The blanks behind the directions: each change rewrites the Directions box unless the provider typed there.
          A taper adds "then" steps, each a sentence of its own; the route on the first applies to all. */}
        {(line.medication !== null || compound !== undefined) && (
          <>
            {compound ? (
              compoundSentences
            ) : (
              <Sentence>
                {/* The first step's dose ⓘ starts the sentence. */}
                {doseInfo(line, '', line.doseNotes?.[0])}
                {patientVerb(line.route)}{' '}
                {stepBlanks(
                  line,
                  '',
                  (patch) => onChange(withDirections(line, patch)),
                  line.doseNotes?.[0],
                  <>
                    <SelectBlank
                      label="route"
                      title="Route"
                      options={PRESCRIPTION_ROUTES}
                      value={line.route || undefined}
                      onChange={(value) =>
                        onChange(withDirections(line, { route: (value as PrescriptionRoute | undefined) ?? '' }))
                      }
                      readOnly={readOnly}
                    />{' '}
                  </>
                )}
                {line.steps.length === 0 ? courseEnd : '.'}
              </Sentence>
            )}
            {/* A dose the directions can't give a unit to: orange; never blocks. */}
            {lineMissingDoseUnit(line) && (
              <DoseWarningBoxes warnings={[NO_DOSE_UNIT_WARNING]} testId="line-dose-no-unit" />
            )}
            {line.steps.map((step, i) => (
              <Sentence
                key={i}
                onRemove={readOnly ? undefined : () => setSteps(line.steps.filter((_, j) => j !== i))}
                removeLabel={`Remove step ${i + 2}`}
              >
                then{' '}
                {stepBlanks(
                  step,
                  `step ${i + 2} `,
                  (patch) => setSteps(line.steps.map((other, j) => (j === i ? { ...other, ...patch } : other))),
                  line.doseNotes?.[i + 1]
                )}
                {i === line.steps.length - 1 ? courseEnd : '.'}
              </Sentence>
            ))}
            {/* The sig the blanks above write, before what the pharmacy hands over. */}
            {!compound && directionsSentence}
            <Sentence>
              Pharmacy dispenses{' '}
              <TextBlank
                label="quantity"
                kind="number"
                value={line.quantityValue}
                onChange={(quantityValue) => update({ quantityValue })}
                readOnly={readOnly}
                need
                min={0}
                step={0.001}
                maxDecimals={3}
              />{' '}
              <SelectBlank
                label="unit"
                title="Unit"
                options={QUANTITY_UNITS.map((unit) => ({ value: unit, label: unitLabel(unit, line.quantityValue) }))}
                value={line.quantityUnit || undefined}
                onChange={(value) => update({ quantityUnit: (value as QuantityUnit | undefined) ?? '' })}
                readOnly={readOnly}
                need
              />
              ,{' '}
              {/* Optional: empty, the blank reads "days supply" without "-day supply" after it, and read-only it's
                  left out. */}
              {!(readOnly && !line.daysSupply) && (
                <>
                  <TextBlank
                    label="days supply"
                    kind="number"
                    value={line.daysSupply}
                    onChange={(daysSupply) => update({ daysSupply })}
                    readOnly={readOnly}
                    min={1}
                  />
                  {line.daysSupply ? '-day supply' : ''},{' '}
                </>
              )}
              <TextBlank
                label="refills"
                kind="number"
                value={line.numberOfRefills}
                onChange={(numberOfRefills) => update({ numberOfRefills })}
                readOnly={readOnly}
                need
                min={0}
              />{' '}
              {Number(line.numberOfRefills) === 1 ? 'refill' : 'refills'}.
            </Sentence>

            <Sentence>
              Note to pharmacy:{' '}
              <TextBlank
                label="note to pharmacy"
                width="520px"
                placeholder="optional"
                value={line.noteToPharmacy}
                onChange={(noteToPharmacy) => update({ noteToPharmacy })}
                readOnly={readOnly}
              />
            </Sentence>

            {!compound && (
              <Sentence>
                Substitution{' '}
                <SelectBlank
                  label="substitution"
                  title="Substitution"
                  options={SUBSTITUTION_OPTIONS}
                  value={line.substitutionAllowed ? 'allowed' : 'not allowed'}
                  onChange={(value) => value && update({ substitutionAllowed: value === 'allowed' })}
                  readOnly={readOnly}
                />
                .{/* Urgent is offered only when wanted: a grey link until clicked. */}
                {line.urgent ? (
                  <>
                    {' '}
                    Urgent:{' '}
                    <Box component="span" sx={{ fontWeight: 700 }}>
                      yes
                    </Box>
                    {!readOnly && <RemoveButton label="Remove urgent" onClick={() => update({ urgent: false })} />}
                  </>
                ) : (
                  !readOnly && (
                    <>
                      {' '}
                      <BlankButton
                        label="+ urgent"
                        ghost
                        readOnly={readOnly}
                        onClick={() => update({ urgent: true })}
                      />
                    </>
                  )
                )}
              </Sentence>
            )}
          </>
        )}

        {errors.length > 0 && (
          <FormHelperText error sx={{ mt: 0.5 }}>
            {errors.join('. ')}.
          </FormHelperText>
        )}
      </Box>
    </Box>
  );
};
