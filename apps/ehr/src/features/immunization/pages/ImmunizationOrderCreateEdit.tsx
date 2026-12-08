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
  useRecordExternalImmunization,
} from '../../visits/in-person/hooks/useImmunization';
import {
  emptyExternalLine,
  ExternalImmunizationLine,
  externalLineDraft,
  externalLineErrors,
  externalLineFrom,
  externalLineToRequest,
  isUntouchedOrderForm,
  orderButtonLabel,
} from '../components/externalImmunizationLine';
import { ExternalImmunizationSentences } from '../components/ExternalImmunizationSentences';
import {
  applyImmunizationQuickPick,
  draftAdministrationDetails,
  emptyImmunizationForm,
  immunizationFormFromOrder,
  ImmunizationFormValues,
  immunizationOrderErrors,
  immunizationOrderRequest,
} from '../components/immunizationForm';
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
  const { mutateAsync: recordExternal } = useRecordExternalImmunization();
  const [isOrderSaving, setIsOrderSaving] = useState(false);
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

  const [entered, setEntered] = useState<ImmunizationFormValues>(() => {
    const empty = emptyImmunizationForm();
    if (!isCreating) return empty;
    const {
      administrationDetails,
      externalLines: _externalLines,
      hasNavigatedAway: _hasNavigatedAway,
      ...details
    } = draft;
    return {
      details: { ...empty.details, ...details },
      administrationDetails: { ...empty.administrationDetails, ...administrationDetails },
    };
  });
  // The default provider is not the user's change, so it starts no draft.
  const values = useMemo<ImmunizationFormValues>(
    () =>
      isCreating && defaultProvider && !entered.details.orderedProvider
        ? { ...entered, details: { ...entered.details, orderedProvider: defaultProvider } }
        : entered,
    [isCreating, defaultProvider, entered]
  );
  // Doses administered externally, recorded with the same save as the order. Only a new order's page has them.
  const [externalLines, setExternalLines] = useState<ExternalImmunizationLine[]>(() =>
    isCreating ? (draft.externalLines ?? []).map(externalLineFrom) : []
  );
  const [dirty, setDirty] = useState(false);
  const [orderAttempted, setOrderAttempted] = useState(false);

  const changeValues = (next: ImmunizationFormValues): void => {
    setDirty(true);
    setEntered(next);
  };

  const changeExternalLines = (change: (current: ExternalImmunizationLine[]) => ExternalImmunizationLine[]): void => {
    setDirty(true);
    setExternalLines(change);
  };

  // With external lines on the page, an order form nothing was written in is not ordered: the page then only
  // records the external doses.
  const orderIncluded = externalLines.length === 0 || !isUntouchedOrderForm(entered);
  const orderErrors = orderIncluded ? immunizationOrderErrors(values) : [];

  useEffect(() => {
    if (!isCreating || !encounterId || !dirty || isOrderSaved) return;
    setDraft(encounterId, {
      ...values.details,
      administrationDetails: draftAdministrationDetails(values),
      externalLines: externalLines.map(externalLineDraft),
    });
  }, [isCreating, encounterId, dirty, isOrderSaved, values, externalLines, setDraft]);

  const { data: ordersResponse, isLoading: isOrderLoading } = useGetImmunizationOrders({ orderId });
  useEffect(() => {
    if (!orderId) return;
    const order = ordersResponse?.orders?.find((order) => order.id === orderId);
    if (order) setEntered(immunizationFormFromOrder(order));
  }, [ordersResponse, orderId]);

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
  } = useImmunizationQuickPickManagement({ getValues: () => values });

  const onQuickPickSelect = (quickPick: ImmunizationQuickPickData): void =>
    changeValues(applyImmunizationQuickPick(values, quickPick, true));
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

  // The order is saved first, then each external dose in turn. What was saved leaves the page, so after a failure
  // part-way exactly the unsaved ones (and their draft) are left to try again, and nothing is saved twice.
  const order = async (): Promise<void> => {
    setOrderAttempted(true);
    if (orderErrors.length > 0 || externalLines.some((line) => externalLineErrors(line).length > 0)) return;
    setIsOrderSaving(true);
    let ordered = false;
    let recorded = 0;
    try {
      if (orderIncluded) {
        await createUpdateOrder(immunizationOrderRequest(values, encounterId, orderId));
        ordered = true;
        if (isCreating && externalLines.length > 0) {
          clearDraft(encounterId);
          setDirty(true);
          setOrderAttempted(false);
          setEntered(emptyImmunizationForm());
        }
      }
      for (const line of externalLines) {
        await recordExternal(externalLineToRequest(line, encounterId));
        recorded += 1;
        changeExternalLines((current) => current.filter((item) => item.key !== line.key));
      }
    } catch (error) {
      const message = getApiError({ error, defaultError: 'An error occurred while saving the immunization order.' });
      const saved = [
        ordered ? 'The immunization was ordered' : '',
        recorded ? `${recorded} of ${externalLines.length} external immunizations recorded` : '',
      ].filter(Boolean);
      enqueueSnackbar(saved.length ? `${saved.join(', ')}. ${message}` : message, { variant: 'error' });
      return;
    } finally {
      setIsOrderSaving(false);
    }
    setIsOrderSaved(true);
    if (isCreating && encounterId) clearDraft(encounterId);
    finish();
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
    setEntered(emptyImmunizationForm());
    setExternalLines([]);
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
            <ImmunizationSentences
              values={values}
              onChange={changeValues}
              quickPicks={isCreating ? mergedQuickPicks : undefined}
              quickPicksLoading={mergedQuickPicksLoading}
              onQuickPick={onQuickPickSelect}
              onSaveQuickPick={isAdmin && isCreating ? () => void openQuickPickDialog() : undefined}
              errors={orderAttempted ? orderErrors : []}
              readOnly={isReadOnly}
              collapseAdministration
            />
            {externalLines.map((line, index) => (
              <ExternalImmunizationSentences
                key={line.key}
                line={line}
                index={index}
                onChange={(next) =>
                  changeExternalLines((current) => current.map((item) => (item.key === line.key ? next : item)))
                }
                onRemove={() => changeExternalLines((current) => current.filter((item) => item.key !== line.key))}
                errors={orderAttempted ? externalLineErrors(line) : []}
                readOnly={isReadOnly}
              />
            ))}
            {isCreating && !isReadOnly && (
              <Box>
                <Button
                  size="small"
                  startIcon={<Add />}
                  sx={{ textTransform: 'none' }}
                  onClick={() => changeExternalLines((current) => [...current, emptyExternalLine()])}
                  data-testid={dataTestIds.orderVaccinePage.addExternalButton}
                >
                  Add an externally administered immunization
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
                loading={isOrderSaving}
                variant="contained"
                color="primary"
                size="large"
                sx={ROUNDED_BUTTON_SX}
                onClick={() => void order()}
                data-testid={dataTestIds.orderVaccinePage.orderVaccineButton}
              >
                {orderId ? 'Save changes' : orderButtonLabel([...(orderIncluded ? [values] : []), ...externalLines])}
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
          <OrderHistoryTable
            showActions={false}
            administeredOnly
            immunizationInput={{ patientId: patient?.id }}
            canDeleteExternal={!isReadOnly}
          />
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
