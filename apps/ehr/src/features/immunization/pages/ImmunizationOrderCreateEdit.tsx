import { Add } from '@mui/icons-material';
import { Box, Button, Divider, Stack } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AccordionCard } from 'src/components/AccordionCard';
import { BaseBreadcrumbs } from 'src/components/BaseBreadcrumbs';
import { CustomDialog } from 'src/components/dialogs/CustomDialog';
import { useIsInlineFlow } from 'src/components/InlineFlow';
import { UnsavedDraftWarning } from 'src/components/UnsavedDraftWarning';
import { dataTestIds } from 'src/constants/data-test-ids';
import { ButtonRounded } from 'src/features/visits/in-person/components/RoundedButton';
import { WarningBlock } from 'src/features/visits/in-person/components/WarningBlock';
import { getImmunizationMARUrl } from 'src/features/visits/in-person/routing/helpers';
import { QuickPickSaveDialogs } from 'src/features/visits/shared/components/QuickPickSaveDialogs';
import { useGetAppointmentAccessibility } from 'src/features/visits/shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { enqueueOrderDeleteWarnings } from 'src/features/visits/shared/utils/orderDeleteWarnings';
import { useCommandPaletteSource } from 'src/hooks/useCommandPaletteSource';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { usePendingQuickPick } from 'src/hooks/usePendingQuickPick';
import { useImmunizationOrderStore, useMarkDraftNavigatedAway } from 'src/state/draft-data.store';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { RoleType } from 'utils/lib/types/api/user.types';
import { PageHeader } from '../../visits/in-person/components/medication-administration/PageHeader';
import {
  useCancelImmunizationOrder,
  useCreateUpdateImmunizationOrder,
  useGetImmunizationOrders,
} from '../../visits/in-person/hooks/useImmunization';
import {
  applyImmunizationQuickPick,
  emptyImmunizationForm,
  immunizationFormFromOrder,
  ImmunizationFormValues,
  immunizationOrderErrors,
  immunizationOrderRequest,
} from '../components/immunizationForm';
import {
  draftFromLines,
  emptyImmunizationLine,
  ImmunizationLine,
  immunizationLineFrom,
  linesFromDraft,
  orderButtonLabel,
} from '../components/immunizationLines';
import { ImmunizationSectionLabel, ImmunizationSentences } from '../components/ImmunizationSentences';
import { OrderHistoryTable } from '../components/OrderHistoryTable';
import { useImmunizationQuickPickManagement } from '../hooks/useImmunizationQuickPickManagement';

const ROUNDED_BUTTON_SX = { borderRadius: '20px', textTransform: 'none' } as const;

interface ImmunizationOrderCreateEditProps {
  orderId?: string;
  onFinished?: () => void;
}

export const ImmunizationOrderCreateEdit: React.FC<ImmunizationOrderCreateEditProps> = ({
  orderId: orderIdProp,
  onFinished,
}) => {
  const navigate = useNavigate();
  const isInlineFlow = useIsInlineFlow();
  const { id: appointmentId, orderId: orderIdFromUrl } = useParams();
  const orderId = orderIdProp ?? orderIdFromUrl;
  const {
    resources: { encounter, patient },
  } = useAppointmentData(appointmentId);

  const isCreating = !orderId;
  const encounterId = encounter?.id ?? '';

  const { setDraft, clearDraft, hasDraft, getDraft } = useImmunizationOrderStore();
  const draft = getDraft(encounterId);

  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const [isImmunizationHistoryCollapsed, setIsImmunizationHistoryCollapsed] = useState(false);
  const [isOrderSaved, setIsOrderSaved] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const { mutateAsync: createUpdateOrder } = useCreateUpdateImmunizationOrder();
  const { mutateAsync: cancelOrder, isPending: isDeleting } = useCancelImmunizationOrder(encounterId);

  const currentUser = useEvolveUser();
  const isAdmin = currentUser?.hasRole([RoleType.Administrator]) ?? false;
  const currentUserProviderId = getIdFromReference(currentUser?.profile);
  const currentUserHasProviderRole = currentUser?.hasRole?.([RoleType.Provider]);
  const currentUserName = currentUser?.userName;
  const defaultProvider = useMemo(
    () =>
      currentUserHasProviderRole && currentUserProviderId
        ? { id: currentUserProviderId, name: currentUserName ?? '' }
        : undefined,
    [currentUserHasProviderRole, currentUserProviderId, currentUserName]
  );

  useMarkDraftNavigatedAway({ encounterId, setDraft, hasDraft });

  const finish = onFinished ?? ((): void => navigate(getImmunizationMARUrl(appointmentId!)));

  // A new order starts from the draft's lines; the order being edited is loaded into its one line below.
  const [entered, setEntered] = useState<ImmunizationLine[]>(() => {
    const drafted = isCreating ? linesFromDraft(draft) : [];
    return drafted.length ? drafted : [emptyImmunizationLine()];
  });
  // The default provider is not the user's change, so it starts no draft.
  const lines = useMemo<ImmunizationLine[]>(
    () =>
      isCreating && defaultProvider
        ? entered.map((line) =>
            line.details.orderedProvider
              ? line
              : { ...line, details: { ...line.details, orderedProvider: defaultProvider } }
          )
        : entered,
    [isCreating, defaultProvider, entered]
  );
  const [dirty, setDirty] = useState(false);
  const [orderAttempted, setOrderAttempted] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const linesRef = useRef(lines);
  linesRef.current = lines;

  /** A change of the user's: the draft follows it. */
  const changeLines = useCallback((update: (current: ImmunizationLine[]) => ImmunizationLine[]): void => {
    setDirty(true);
    setEntered(update);
  }, []);
  const updateLine = (key: number, next: ImmunizationFormValues): void =>
    changeLines((current) => current.map((line) => (line.key === key ? { ...next, key } : line)));
  const removeLine = (key: number): void => changeLines((current) => current.filter((line) => line.key !== key));

  // The draft holds every line of a new order, once the user has changed something; not the lines already saved.
  useEffect(() => {
    if (!isCreating || !encounterId || !dirty || isOrderSaved) return;
    setDraft(encounterId, draftFromLines(lines, getDraft(encounterId)));
  }, [isCreating, encounterId, dirty, isOrderSaved, lines, setDraft, getDraft]);

  const { data: ordersResponse, isLoading: isOrderLoading } = useGetImmunizationOrders({ orderId });
  useEffect(() => {
    if (!orderId) return;
    const order = ordersResponse?.orders?.find((order) => order.id === orderId);
    if (order) setEntered([immunizationLineFrom(immunizationFormFromOrder(order))]);
  }, [ordersResponse, orderId]);

  // The quick pick save dialog reads the line it was opened from, as the line stands when it saves.
  const quickPickLineKey = useRef<number>();
  const {
    mergedQuickPicks,
    mergedQuickPicksLoading,
    quickPickDialogOpen,
    setQuickPickDialogOpen,
    quickPickName,
    setQuickPickName,
    existingQuickPicks,
    quickPickSaving,
    openQuickPickDialog,
    onSaveAsQuickPick,
  } = useImmunizationQuickPickManagement({
    getValues: () => linesRef.current.find((line) => line.key === quickPickLineKey.current) ?? emptyImmunizationForm(),
  });
  const openSaveQuickPickDialog = (line: ImmunizationLine): void => {
    quickPickLineKey.current = line.key;
    void openQuickPickDialog();
  };

  /** A quick pick from the command palette fills the first line without a vaccine, else a new line. */
  const onQuickPickSelect = (quickPick: ImmunizationQuickPickData): void => {
    const added = emptyImmunizationLine();
    changeLines((current) => {
      const target = current.find((line) => !line.details.medication) ?? added;
      const filled = { ...applyImmunizationQuickPick(target, quickPick, true), key: target.key };
      return target === added ? [...current, filled] : current.map((line) => (line === target ? filled : line));
    });
  };
  const addLine = (): void => {
    const added = emptyImmunizationLine();
    changeLines((current) => [...current, added]);
  };
  // the command palette and a pending quick pick call the latest one
  const onQuickPickSelectRef = useRef(onQuickPickSelect);
  onQuickPickSelectRef.current = onQuickPickSelect;

  const commandPaletteItems = useMemo(
    () =>
      orderId || isReadOnly
        ? []
        : mergedQuickPicks.map((quickPick) => {
            const doseAndUnits = quickPick.dose && quickPick.units ? `${quickPick.dose} ${quickPick.units}` : undefined;

            return {
              id: `immunization-${quickPick.id ?? quickPick.name}`,
              label: [quickPick.name, doseAndUnits].filter(Boolean).join(', '),
              category: 'Add Immunization',
              onSelect: () => onQuickPickSelectRef.current(quickPick),
            };
          }),
    [isReadOnly, mergedQuickPicks, orderId]
  );
  useCommandPaletteSource('immunization-quick-picks', commandPaletteItems);

  const handlePendingQuickPick = useCallback(
    (payload: ImmunizationQuickPickData) => {
      if (isReadOnly) {
        return;
      }
      onQuickPickSelectRef.current(payload);
    },
    [isReadOnly]
  );
  usePendingQuickPick('immunizations', handlePendingQuickPick, !isOrderLoading);

  // The create endpoint takes one order, so each line is sent in turn. A saved line leaves the form, so a failure
  // part-way leaves exactly the unsaved ones (and their draft) to try again, and a retry orders nothing twice.
  const order = async (): Promise<void> => {
    if (ordering) return;
    setOrderAttempted(true);
    if (lines.some((line) => immunizationOrderErrors(line).length > 0)) return;
    setOrdering(true);
    let saved = 0;
    try {
      for (const line of lines) {
        await createUpdateOrder(immunizationOrderRequest(line, encounterId, orderId));
        saved += 1;
        if (isCreating) removeLine(line.key);
      }
      setIsOrderSaved(true);
      if (isCreating && encounterId) clearDraft(encounterId);
      finish();
    } catch (error) {
      const message = getApiError({ error, defaultError: 'An error occurred while saving the immunization order.' });
      enqueueSnackbar(saved ? `${saved} of ${lines.length} immunizations ordered. ${message}` : message, {
        variant: 'error',
      });
    } finally {
      setOrdering(false);
    }
  };

  const handleDeleteOrder = async (): Promise<void> => {
    if (!orderId) return;
    try {
      const response = await cancelOrder({ orderId });
      enqueueOrderDeleteWarnings(response);
      finish();
    } catch {
      setIsDeleteDialogOpen(false);
      enqueueSnackbar('An error occurred while deleting the immunization order. Please try again.', {
        variant: 'error',
      });
    }
  };

  const handleBack = (): void => {
    if (isCreating && encounterId) clearDraft(encounterId);
    finish();
  };

  const handleClearForm = (): void => {
    clearDraft(encounterId);
    setDirty(false);
    setOrderAttempted(false);
    setEntered([emptyImmunizationLine()]);
  };

  return (
    <>
      <Stack spacing={2}>
        {!isInlineFlow && (
          <BaseBreadcrumbs
            sectionName={orderId ? 'Edit Immunization Order' : 'Order Immunization'}
            baseCrumb={{ label: 'Immunizations', path: getImmunizationMARUrl(appointmentId ?? '') }}
          />
        )}
        <PageHeader
          title={orderId ? 'Edit Immunization Order' : 'Order Immunization'}
          variant="h3"
          component="h1"
          dataTestId={dataTestIds.orderVaccinePage.title}
        />

        {isCreating && hasDraft(encounterId) && (
          <UnsavedDraftWarning
            message={
              draft.hasNavigatedAway
                ? 'Your previously entered data has been restored. Click "Clear Form" to start fresh.'
                : 'You have an immunization order in progress. Your draft will be saved.'
            }
          />
        )}

        <AccordionCard>
          <Stack spacing={1.5} style={{ padding: '24px' }}>
            <ImmunizationSectionLabel>Immunizations</ImmunizationSectionLabel>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {lines.map((line, index) => (
                <ImmunizationSentences
                  key={line.key}
                  values={line}
                  index={index}
                  onChange={(next) => updateLine(line.key, next)}
                  onRemove={
                    isCreating && !isReadOnly && !ordering && lines.length > 1 ? () => removeLine(line.key) : undefined
                  }
                  quickPicks={isCreating ? mergedQuickPicks : undefined}
                  quickPicksLoading={mergedQuickPicksLoading}
                  onQuickPick={(quickPick) => updateLine(line.key, applyImmunizationQuickPick(line, quickPick, true))}
                  onSaveQuickPick={isAdmin && isCreating ? () => openSaveQuickPickDialog(line) : undefined}
                  errors={orderAttempted ? immunizationOrderErrors(line) : []}
                  readOnly={isReadOnly}
                  collapseAdministration
                />
              ))}
            </Box>
            {isCreating && !isReadOnly && (
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  startIcon={<Add />}
                  sx={{ textTransform: 'none' }}
                  disabled={ordering}
                  onClick={addLine}
                >
                  Add another immunization
                </Button>
              </Box>
            )}
            <WarningBlock
              title="Safety Alert"
              text="Vaccine orders do not automatically check for patient allergies (unlike medication orders). Before proceeding, please manually review the patient's allergies and confirm there is no risk of allergy to the vaccine or its components."
            />

            <Divider orientation="horizontal" />

            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Stack direction="row" spacing={1}>
                <ButtonRounded variant="outlined" color="primary" size="large" onClick={handleBack}>
                  Back
                </ButtonRounded>
                {isCreating && hasDraft(encounterId) && (
                  <ButtonRounded variant="outlined" color="primary" size="large" onClick={handleClearForm}>
                    Clear Form
                  </ButtonRounded>
                )}
                {orderId && (
                  <>
                    <Button
                      variant="outlined"
                      color="error"
                      size="large"
                      loading={isDeleting}
                      onClick={() => setIsDeleteDialogOpen(true)}
                      sx={ROUNDED_BUTTON_SX}
                    >
                      Delete Order
                    </Button>
                    <CustomDialog
                      open={isDeleteDialogOpen}
                      handleClose={() => setIsDeleteDialogOpen(false)}
                      title="Delete immunization order"
                      description="Are you sure you want to delete the immunization order?"
                      closeButtonText="Cancel"
                      closeButton={false}
                      handleConfirm={handleDeleteOrder}
                      confirmText={isDeleting ? 'Deleting...' : 'Delete'}
                      confirmLoading={isDeleting}
                    />
                  </>
                )}
              </Stack>
              <Button
                disabled={isOrderLoading || isOrderSaved || isReadOnly}
                loading={ordering}
                variant="contained"
                color="primary"
                size="large"
                sx={ROUNDED_BUTTON_SX}
                onClick={() => void order()}
                data-testid={dataTestIds.orderVaccinePage.orderVaccineButton}
              >
                {orderId ? 'Save changes' : orderButtonLabel(lines)}
              </Button>
            </Stack>
          </Stack>
        </AccordionCard>

        <AccordionCard
          label="Immunization history"
          collapsed={isImmunizationHistoryCollapsed}
          onSwitch={() => setIsImmunizationHistoryCollapsed((prev) => !prev)}
          withBorder={false}
        >
          <OrderHistoryTable showActions={false} administeredOnly immunizationInput={{ patientId: patient?.id }} />
        </AccordionCard>
      </Stack>

      <QuickPickSaveDialogs
        open={quickPickDialogOpen}
        name={quickPickName}
        onNameChange={setQuickPickName}
        existingQuickPicks={existingQuickPicks}
        saving={quickPickSaving}
        onClose={() => setQuickPickDialogOpen(false)}
        onSave={(overwriteId) => void onSaveAsQuickPick(overwriteId)}
        entityLabel="immunization"
      />
    </>
  );
};
