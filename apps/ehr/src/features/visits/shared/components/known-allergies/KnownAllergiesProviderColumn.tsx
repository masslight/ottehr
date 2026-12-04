import { otherColors } from '@ehrTheme/colors';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { Box, Chip, CircularProgress, debounce, Divider, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { FC, useCallback, useMemo, useRef, useState } from 'react';
import { RoundedButton } from 'src/components/RoundedButton';
import { dataTestIds } from 'src/constants/data-test-ids';
import { sortByRecencyAndStatus } from 'src/helpers';
import { useCommandPaletteSource } from 'src/hooks/useCommandPaletteSource';
import { useMergedAllergyQuickPicks } from 'src/hooks/useMergedQuickPicks';
import { usePendingQuickPick } from 'src/hooks/usePendingQuickPick';
import { formatAllergyWithReactions } from 'utils/lib/fhir/allergy-reactions';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { AllergyDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { AllergyQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { DeleteIconButton } from '../../../../../components/DeleteIconButton';
import {
  MEDICATION_MENU_PAPER_SX,
  MedicationMenu,
} from '../../../in-person/components/medication-administration/medication-editable-card/OrderSentences';
import { PopoverBlank, Sentence, TextBlank } from '../../../in-person/components/procedures/narrative/InlineBlanks';
import { useChartData } from '../../hooks/useChartData';
import { useChartDataArrayValue } from '../../hooks/useChartDataArrayValue';
import { useGetAppointmentAccessibility } from '../../hooks/useGetAppointmentAccessibility';
import { useGetAllergiesSearch, useTriggerErxPatientSync } from '../../stores/appointment/appointment.queries';
import {
  ChartDataState,
  useAppointmentData,
  useDeleteChartData,
  useSaveChartData,
} from '../../stores/appointment/appointment.store';
import { medicationStatusMapper } from '../plan-tab/ERxContainer';
import { ProviderSideListSkeleton } from '../ProviderSideListSkeleton';
import { ReactionBlank } from './ReactionBlank';

export const KnownAllergiesProviderColumn: FC = () => {
  const { chartData, isLoading: isChartDataLoading } = useChartData();
  const { appointment, patient, encounter } = useAppointmentData();
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const allergies = sortByRecencyAndStatus(chartData?.allergies ?? []);
  const length = allergies.length;

  // Keep the eRx provider's allergy list in sync after each add/toggle (delete doesn't produce bug).
  // Runs in the background (see useTriggerErxPatientSync).
  const { triggerSync } = useTriggerErxPatientSync({ patient, encounter });

  return (
    <Box
      sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
      data-testid={dataTestIds.allergies.knownAllergiesColumn}
    >
      {isChartDataLoading && <ProviderSideListSkeleton />}

      {length > 0 && !isChartDataLoading && (
        <Box
          sx={{ display: 'flex', flexDirection: 'column', gap: isReadOnly ? 1 : 0 }}
          data-testid={dataTestIds.allergies.knownAllergiesList}
        >
          {allergies.map((value, index) => (
            <AllergyListItem
              key={value.resourceId || `new${index}`}
              value={value}
              index={index}
              length={length}
              onAllergyChange={triggerSync}
            />
          ))}
        </Box>
      )}

      {allergies.length === 0 && isReadOnly && !isChartDataLoading && isTelemedAppointment(appointment) && (
        <Typography color="secondary.light">Missing. Patient input must be reconciled by provider</Typography>
      )}

      {!isReadOnly && <AddAllergyField onAllergyChange={triggerSync} />}
    </Box>
  );
};

const setUpdatedAllergy = (
  chartDataSetState: (updater: Partial<ChartDataState> | ((state: ChartDataState) => Partial<ChartDataState>)) => void,
  updatedAllergy?: AllergyDTO
): void => {
  if (updatedAllergy) {
    // todo: check is valid
    chartDataSetState((prevState) => ({
      chartData: {
        ...prevState.chartData!,
        allergies: prevState.chartData?.allergies?.map((allergy) =>
          allergy.resourceId === updatedAllergy.resourceId ? updatedAllergy : allergy
        ),
      },
    }));
  }
};

const AllergyListItem: FC<{
  value: AllergyDTO;
  index: number;
  length: number;
  onAllergyChange: () => void;
}> = ({ value, index, length, onAllergyChange }) => {
  const [note, setNote] = useState(value.note || '');
  const areNotesEqual = note.trim() === (value.note || '');
  const { chartDataSetState } = useChartData({ refetchOnMount: false });
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const { mutate: updateChartData, isPending: isUpdateLoading } = useSaveChartData();
  const { mutate: deleteChartData, isPending: isDeleteLoading } = useDeleteChartData();
  const isLoading = isUpdateLoading || isDeleteLoading;
  const isLoadingOrAwaiting = isLoading || !areNotesEqual;
  const isAlreadySaved = !!value.resourceId;
  // The server rewrites the whole allergy, so the debounced note save reads the allergy as it is now
  // (its reactions included), not as it was when the save function was made.
  const latestValue = useRef(value);
  latestValue.current = value;

  const updateNote = useMemo(
    () =>
      debounce((input: string) => {
        updateChartData(
          {
            allergies: [{ ...latestValue.current, note: input.trim() || undefined }],
          },
          {
            onSuccess: (data) => {
              const updatedAllergy = data.chartData.allergies?.[0];
              setUpdatedAllergy(chartDataSetState, updatedAllergy);
            },
            onError: () => {
              enqueueSnackbar('An error has occurred while updating allergy note. Please try again.', {
                variant: 'error',
              });
            },
          }
        );
      }, 1500),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value.current]
  );

  const updateCurrent = (newCurrentValue: boolean): void => {
    updateChartData(
      {
        allergies: [{ ...value, current: newCurrentValue, note: newCurrentValue ? undefined : value.note }],
      },
      {
        onSuccess: (data) => {
          if (newCurrentValue) {
            setNote('');
          }
          const updatedAllergy = data.chartData.allergies?.[0];
          setUpdatedAllergy(chartDataSetState, updatedAllergy);
          onAllergyChange();
        },
        onError: () => {
          enqueueSnackbar('An error has occurred while updating allergy status. Please try again.', {
            variant: 'error',
          });
        },
      }
    );
  };

  const replaceAllergy = (allergy: AllergyDTO): void =>
    chartDataSetState(
      (prevState) => ({
        chartData: {
          ...prevState.chartData!,
          allergies: prevState.chartData?.allergies?.map((item) =>
            item.resourceId === allergy.resourceId ? allergy : item
          ),
        },
      }),
      { invalidateQueries: false }
    );

  const updateReactions = (reactions: string[]): void => {
    const previous = value;
    const updated = { ...value, reactions };
    // Optimistic, so a note or switch save right after sends these reactions.
    replaceAllergy(updated);
    updateChartData(
      { allergies: [updated] },
      {
        onSuccess: (data) => setUpdatedAllergy(chartDataSetState, data.chartData.allergies?.[0]),
        onError: () => {
          enqueueSnackbar('An error has occurred while updating allergy reactions. Please try again.', {
            variant: 'error',
          });
          replaceAllergy(previous);
        },
      }
    );
  };

  const deleteAllergy = (): void => {
    // Optimistic update
    chartDataSetState(
      (prevState) => ({
        chartData: {
          ...prevState.chartData!,
          allergies: prevState.chartData?.allergies?.filter((allergy) => allergy.resourceId !== value.resourceId),
        },
      }),
      { invalidateQueries: false }
    );
    deleteChartData(
      {
        allergies: [value],
      },
      {
        onSuccess: () => {
          // No need to update again, optimistic update already applied
        },
        onError: () => {
          enqueueSnackbar('An error has occurred while deleting allergy. Please try again.', {
            variant: 'error',
          });
          // Rollback to previous state
          chartDataSetState((prevState) => ({
            chartData: {
              ...prevState.chartData!,
              allergies: [...(prevState.chartData?.allergies || []), value],
            },
          }));
        },
      }
    );
  };

  const nameSx = { fontWeight: 600, color: !value.current ? 'text.secondary' : undefined };
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        ...(isReadOnly ? {} : { py: '10px', borderBottom: `1px solid ${otherColors.solidLine}` }),
      }}
      data-testid={dataTestIds.allergies.knownAllergiesListItem}
    >
      {isReadOnly ? (
        <Typography sx={{ color: (theme) => (!value.current ? theme.palette.text.secondary : undefined) }}>
          {formatAllergyWithReactions(value.name ?? '', value.reactions)}
          {` | ${value.current ? 'Current' : 'Inactive'}${value.note ? ' | Note: ' + value.note : ''}`}
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
            <Sentence>
              <Box component="strong" sx={nameSx}>
                {value.name}
              </Box>{' '}
              — reaction:{' '}
              <ReactionBlank
                value={value.reactions ?? []}
                onCommit={updateReactions}
                disabledReason={isLoading || !isAlreadySaved ? 'Saving…' : undefined}
                dataTestId={dataTestIds.allergies.knownAllergiesReactionBlank}
              />
              .
            </Sentence>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pt: '2px' }}>
            <StatusChip
              current={!!value.current}
              disabled={isLoadingOrAwaiting || !isAlreadySaved}
              onToggle={() => updateCurrent(!value.current)}
            />
            <DeleteIconButton
              disabled={isLoadingOrAwaiting || !isAlreadySaved}
              onClick={deleteAllergy}
              dataTestId={dataTestIds.allergies.knownAllergiesListItemDeleteButton}
            />
          </Box>
        </Box>
      )}

      {!value.current && !isReadOnly && (
        <TextField
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            updateNote(e.target.value);
          }}
          disabled={(isLoading && areNotesEqual) || !isAlreadySaved}
          size="small"
          fullWidth
          multiline
          label="Notes for inactive allergy"
          InputProps={{
            endAdornment: !areNotesEqual && (
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CircularProgress size="20px" />
              </Box>
            ),
          }}
        />
      )}

      {isReadOnly && index + 1 !== length && <Divider />}
    </Box>
  );
};

const statusChipColors = {
  current: medicationStatusMapper.active,
  inactive: { background: { primary: '#EEEEEE' }, color: { primary: '#616161' } },
};

/** Current or Inactive, styled as the eRx status chip; a click switches it. Disabled with "Saving…" while it saves. */
const StatusChip: FC<{ current: boolean; disabled: boolean; onToggle: () => void }> = ({
  current,
  disabled,
  onToggle,
}) => {
  const colors = statusChipColors[current ? 'current' : 'inactive'];
  return (
    <Tooltip title={disabled ? 'Saving…' : `Mark ${current ? 'inactive' : 'current'}`} disableInteractive>
      <span>
        <Chip
          size="small"
          label={
            <Stack component="span" direction="row" alignItems="center" gap="3px">
              {current ? 'Current' : 'Inactive'}
              <SwapHorizIcon sx={{ fontSize: 14, opacity: 0.8 }} />
            </Stack>
          }
          disabled={disabled}
          onClick={onToggle}
          sx={{
            borderRadius: '4px',
            fontWeight: 500,
            textTransform: 'uppercase',
            background: colors.background.primary,
            color: colors.color.primary,
            '&:hover, &:focus-visible': { background: colors.background.primary, filter: 'brightness(.95)' },
          }}
        />
      </span>
    </Tooltip>
  );
};

const OTHER_ALLERGY = 'Other';
const QUICK_PICK_LIMIT = 10;
const SEARCH_MIN_LENGTH = 3;

interface PickedAllergen {
  name: string;
  id?: string;
}

const AddAllergyField: FC<{ onAllergyChange: () => void }> = ({ onAllergyChange }) => {
  const { quickPicks: allergyQuickPicks, loading: allergyQuickPicksLoading } = useMergedAllergyQuickPicks();
  const { chartData, isChartDataLoading, setPartialChartData } = useChartData();
  const { onSubmit, isLoading } = useChartDataArrayValue('allergies');

  const [picked, setPicked] = useState<PickedAllergen | null>(null);
  const [reactions, setReactions] = useState<string[]>([]);
  // Picking an agent/substance opens its reaction list straight away.
  const [reactionsOpenSignal, setReactionsOpenSignal] = useState(0);
  const openReactions = (): void => setReactionsOpenSignal((signal) => signal + 1);
  // "Other" picked: the blank becomes a text box for the allergy's name.
  const [otherName, setOtherName] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const { isFetching: isSearching, data } = useGetAllergiesSearch(debouncedSearchTerm);

  const allergiesSearchResults = useMemo(() => {
    if (!data || isSearching) return [];
    // A brand name different from the name shows in parentheses, and that is the saved name.
    return data.map((allergy) => ({
      name:
        allergy.brandName && allergy.brandName !== allergy.name
          ? `${allergy.name} (${allergy.brandName})`
          : allergy.name,
      id: allergy.id?.toString(),
    }));
  }, [data, isSearching]);

  const debouncedHandleInputChange = useMemo(
    () =>
      debounce((data: string) => {
        if (data.length > 2) {
          setDebouncedSearchTerm(data);
        }
      }, 800),
    []
  );

  const resetDraft = (): void => {
    setPicked(null);
    setOtherName(null);
    setReactions([]);
  };

  // Only the grey box's own Add empties it: the search bar's quick add leaves a half-filled sentence alone.
  const handleSelectOption = async (
    allergen: PickedAllergen,
    reactions?: string[],
    onSaved?: () => void
  ): Promise<void> => {
    const newValue = {
      name: allergen.name,
      id: allergen.id,
      reactions: reactions?.length ? reactions : undefined,
      current: true,
      lastUpdated: new Date().toISOString(),
    };
    const prevAllergies = [...(chartData?.allergies ?? [])];

    try {
      setPartialChartData(
        {
          allergies: [...(chartData?.allergies || []), newValue],
        },
        { invalidateQueries: false }
      );
      await onSubmit(newValue);
      onAllergyChange();
      onSaved?.();
    } catch {
      // Rollback to previous state
      setPartialChartData({
        allergies: prevAllergies,
      });
    }
  };

  const handleQuickPickSelect = async (quickPick: (typeof allergyQuickPicks)[number]): Promise<void> => {
    await handleSelectOption({ name: quickPick.name, id: quickPick.allergyId?.toString() });
  };

  const handleQuickPickSelectRef = useRef(handleQuickPickSelect);
  handleQuickPickSelectRef.current = handleQuickPickSelect;

  // The search bar's "Add Allergy" is a quick add from any screen of the visit: it saves straight away.
  const commandPaletteItems = useMemo(
    () =>
      allergyQuickPicks.map((quickPick) => ({
        id: `allergy-${quickPick.id ?? quickPick.name}`,
        label: quickPick.name,
        category: 'Add Allergy',
        onSelect: () => void handleQuickPickSelectRef.current(quickPick),
      })),
    [allergyQuickPicks]
  );
  useCommandPaletteSource('allergy-quick-picks', commandPaletteItems);

  const handlePendingQuickPick = useCallback((payload: AllergyQuickPickData) => {
    void handleQuickPickSelectRef.current(payload as (typeof allergyQuickPicks)[number]);
  }, []);
  usePendingQuickPick('allergies', handlePendingQuickPick);

  const otherTyped = otherName?.trim();
  const draftAllergen: PickedAllergen | null =
    otherName !== null ? (otherTyped ? { name: `${OTHER_ALLERGY} (${otherTyped})` } : null) : picked;

  const busyReason = isChartDataLoading ? 'Loading…' : isLoading ? 'Saving…' : undefined;
  const addDisabledReason =
    busyReason ??
    (draftAllergen ? undefined : otherName !== null ? 'Type the allergy name first' : 'Pick an agent/substance first');

  const searchReady = query.length >= SEARCH_MIN_LENGTH;
  const searchSettled = searchReady && query === debouncedSearchTerm && !isSearching;
  const searchItems = searchSettled
    ? [
        ...allergiesSearchResults.map((result, index) => ({ value: String(index), label: result.name })),
        { value: OTHER_ALLERGY, label: OTHER_ALLERGY },
      ]
    : [];
  const searchMessage = !searchReady
    ? 'Type to search medications, foods and other substances'
    : !searchSettled
    ? 'Loading…'
    : allergiesSearchResults.length === 0
    ? 'Nothing found for this search'
    : undefined;

  const agentBlank = (
    <Tooltip title={busyReason ?? ''}>
      <span>
        {otherName !== null ? (
          <TextBlank
            label="agent/substance"
            placeholder="Please specify"
            value={otherName}
            onChange={(raw) => setOtherName(raw === '' ? null : raw)}
            // Left empty: back to the agent/substance blank, so the search is there again.
            onBlur={() => !otherName?.trim() && setOtherName(null)}
            readOnly={false}
            autoFocus
            disabled={Boolean(busyReason)}
            dataTestId={dataTestIds.allergies.knownAllergiesInput}
          />
        ) : (
          <PopoverBlank
            label="agent/substance"
            title="Agent/Substance"
            hideTitle
            paperSx={MEDICATION_MENU_PAPER_SX}
            value={picked?.name}
            readOnly={false}
            disabled={Boolean(busyReason)}
            dataTestId={dataTestIds.allergies.knownAllergiesInput}
            onClose={() => setQuery('')}
          >
            {(close) => (
              <MedicationMenu
                label="Agent/Substance"
                medicationsHeading="Agents/Substances"
                quickPicksHeading="Quick picks"
                quickPicksFirst
                quickPickLimit={QUICK_PICK_LIMIT}
                medications={searchItems}
                medicationsLoading={false}
                medicationsMessage={searchMessage}
                onQueryChange={(value) => {
                  setQuery(value);
                  debouncedHandleInputChange(value);
                }}
                quickPicks={allergyQuickPicks.map((quickPick) => ({
                  key: quickPick.id ?? quickPick.name,
                  label: quickPick.name,
                  onSelect: () => {
                    setPicked({ name: quickPick.name, id: quickPick.allergyId?.toString() });
                    close();
                    openReactions();
                  },
                }))}
                quickPicksLoading={allergyQuickPicksLoading}
                onMedication={(value) => {
                  if (value === OTHER_ALLERGY) {
                    setPicked(null);
                    setOtherName('');
                  } else {
                    const result = allergiesSearchResults[Number(value)];
                    if (result) setPicked(result);
                  }
                  close();
                  if (value !== OTHER_ALLERGY) openReactions();
                }}
              />
            )}
          </PopoverBlank>
        )}
      </span>
    </Tooltip>
  );

  return (
    <Box
      sx={{
        backgroundColor: otherColors.formCardBg,
        borderRadius: '4px',
        p: '16px 18px',
        display: 'flex',
        gap: 2,
        alignItems: 'center',
        flexWrap: 'wrap',
      }}
    >
      <Box sx={{ flex: '1 1 360px', minWidth: 0 }}>
        <Sentence>
          {agentBlank} — reaction:{' '}
          <ReactionBlank
            value={reactions}
            onCommit={setReactions}
            openSignal={reactionsOpenSignal}
            disabledReason={busyReason}
            dataTestId={dataTestIds.allergies.knownAllergiesReactionBlank}
          />
          .
        </Sentence>
      </Box>
      <Tooltip title={addDisabledReason ?? ''}>
        <span>
          <RoundedButton
            variant="contained"
            disabled={Boolean(addDisabledReason)}
            data-testid={dataTestIds.allergies.knownAllergiesAddButton}
            onClick={() => draftAllergen && void handleSelectOption(draftAllergen, reactions, resetDraft)}
          >
            Add
          </RoundedButton>
        </span>
      </Tooltip>
    </Box>
  );
};
