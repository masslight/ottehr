import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Chip,
  FormControlLabel,
  Link,
  Menu,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { BaseSyntheticEvent, FC, useEffect, useMemo, useRef, useState } from 'react';
import { Controller, FormProvider, useForm, useFormContext, useWatch } from 'react-hook-form';
import { confirmDestructive } from 'src/components/dialogs/confirmDialog';
import { FormTextField } from 'src/components/form/FormTextField';
import { PhoneInput } from 'src/components/input/PhoneInput';
import { RoundedButton } from 'src/components/RoundedButton';
import { UnsavedDraftWarning } from 'src/components/UnsavedDraftWarning';
import { dataTestIds } from 'src/constants/data-test-ids';
import { addressBookContactLabel } from 'src/features/address-book/AddressBookDialog';
import { AddressBookPicker } from 'src/features/address-book/AddressBookPicker';
import { useContactFields } from 'src/features/address-book/useContactFields';
import { useDocumentPacketPreview } from 'src/features/send-documents/hooks/useDocumentPacketPreview';
import { UppercaseCaptionTypography } from 'src/features/visits/shared/components/UppercaseCaptionTypography';
import { useSpecialtyTransferOptions } from 'src/hooks/useSpecialtyTransferOptions';
import {
  CreateReferralDraft,
  useMarkDraftNavigatedAway,
  useReferralDraftStore,
  withoutDraftState,
} from 'src/state/draft-data.store';
import { getSpecialtyTransferSelectOptions, OTHER_SPECIALTY_TRANSFER_OPTION } from 'utils/lib/fhir/disposition';
import {
  PACKET_DOCUMENT_LABELS,
  PACKET_DOCUMENT_ORDER,
  PACKET_DOCUMENT_UNAVAILABLE_REASONS,
  PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON,
} from 'utils/lib/types/api/document-packet.types';
import {
  isReferralEditable,
  isReferralOpen,
  REFERRAL_ASK_LABELS,
  REFERRAL_ASKS,
  REFERRAL_CLOSE_REASON_LABELS,
  REFERRAL_SCHEDULER_LABELS,
  REFERRAL_SCHEDULERS,
  REFERRAL_STATUS_LABELS,
  REFERRAL_URGENCIES,
  REFERRAL_URGENCY_LABELS,
  ReferralDiagnosis,
  ReferralDTO,
  ReferralEarlierDocument,
} from 'utils/lib/types/api/referrals/referrals.types';
import { AddressBookContact } from 'utils/lib/types/data/address-book';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { CloseReferralDialog } from './CloseReferralDialog';
import { ReferralDiagnosesField } from './ReferralDiagnosesField';
import { ReferralDocumentsPickerDialog } from './ReferralDocumentsPickerDialog';
import {
  deliveryStatusTexts,
  PriorAuthorizationAnswer,
  ReferralFormValues,
  sendBlockedReason,
  specialtyTag,
  toReferralFormValues,
  toSaveReferralInput,
} from './referralForm.helpers';
import { useSaveReferralMutation, useUpdateReferralStatusMutation } from './referrals.queries';
import { usePrintReferralForm } from './usePrintReferralForm';

const SAVE_ERROR = 'Failed to save the referral. Please try again.';
const RECIPIENT_ERROR = 'Pick a directory contact or add a new one, or clear the field so the patient chooses.';

const PRIOR_AUTHORIZATION_OPTIONS: { value: PriorAuthorizationAnswer; label: string }[] = [
  { value: '', label: 'Not specified' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

const requiredText =
  (message: string) =>
  (value: unknown): true | string =>
    (typeof value === 'string' && !!value.trim()) || message;

const earlierDocumentLabel = (document: ReferralEarlierDocument): string => {
  const date = document.visitDate ?? document.date;
  return date ? `${formatDateForDisplay(date)} · ${document.title}` : document.title;
};

interface ReferralFormProps {
  patientId: string;
  encounterId?: string;
  appointmentId?: string;
  referral?: ReferralDTO;
  diagnosisQuickPicks?: ReferralDiagnosis[];
  onDiagnosesAdded?: (diagnoses: ReferralDiagnosis[]) => void;
  onSaved?: (referral: ReferralDTO) => void;
  onDiscard?: () => void;
  /** Open the parent's fax dialog for this referral; the parent owns the fax so it outlives this form. */
  onSendFax?: (referralId: string) => void;
}

interface ReferralFormFieldsProps extends ReferralFormProps {
  specialtyOptions: string[];
}

export const ReferralForm: FC<ReferralFormProps> = (props) => {
  const { options, isLoading } = useSpecialtyTransferOptions();
  if (isLoading) {
    return (
      <Box sx={{ p: 2 }}>
        <Skeleton variant="rounded" height={160} />
      </Box>
    );
  }
  return <ReferralFormWithValues {...props} specialtyOptions={options} />;
};

const ReferralFormWithValues: FC<ReferralFormFieldsProps> = (props) => {
  const draftEncounterId = props.referral ? '' : props.encounterId ?? '';
  const methods = useForm<ReferralFormValues>({
    defaultValues: {
      ...toReferralFormValues(
        props.referral,
        !!(props.encounterId ?? props.referral?.encounterId),
        props.specialtyOptions
      ),
      ...(draftEncounterId ? withoutDraftState(useReferralDraftStore.getState().getDraft(draftEncounterId)) : {}),
    },
  });
  return (
    <FormProvider {...methods}>
      <ReferralFormFields {...props} />
    </FormProvider>
  );
};

const ReferralFormFields: FC<ReferralFormFieldsProps> = ({
  patientId,
  encounterId,
  appointmentId,
  referral,
  diagnosisQuickPicks,
  onDiagnosesAdded,
  specialtyOptions,
  onSaved,
  onDiscard,
  onSendFax,
}) => {
  const printReferralForm = usePrintReferralForm();
  const { control, handleSubmit, setValue, setError, reset, watch, getValues } = useFormContext<ReferralFormValues>();

  const [savedId, setSavedId] = useState(referral?.id);
  const [closing, setClosing] = useState(false);
  const [pickingDocuments, setPickingDocuments] = useState(false);
  const [sendMenuAnchor, setSendMenuAnchor] = useState<HTMLElement | null>(null);
  const saveMutation = useSaveReferralMutation();
  const statusMutation = useUpdateReferralStatusMutation();
  const pickedName = useRef(getValues('recipientName'));
  const savedDiagnoses = useRef(referral?.diagnoses ?? []);

  const draftEncounterId = !referral && !savedId && encounterId ? encounterId : '';
  const setDraft = useReferralDraftStore((state) => state.setDraft);
  const clearDraft = useReferralDraftStore((state) => state.clearDraft);
  const hasDraft = useReferralDraftStore((state) => state.hasDraft);
  const hasReferralDraft = useReferralDraftStore((state) => !!draftEncounterId && state.hasDraft(draftEncounterId));
  const draftNavigatedAway = useReferralDraftStore(
    (state) => !!state.draftsByEncounterId[draftEncounterId]?.hasNavigatedAway
  );
  useMarkDraftNavigatedAway({ encounterId: draftEncounterId, setDraft, hasDraft });

  useEffect(() => {
    if (!draftEncounterId) return;
    const subscription = watch((values, { type }) => {
      if (type === 'change' || useReferralDraftStore.getState().hasDraft(draftEncounterId)) {
        setDraft(draftEncounterId, structuredClone(values) as CreateReferralDraft);
      }
    });
    return () => subscription.unsubscribe();
  }, [draftEncounterId, watch, setDraft]);

  useEffect(() => {
    if (referral) {
      reset(toReferralFormValues(referral, true, specialtyOptions));
      pickedName.current = referral.recipient?.name ?? '';
      savedDiagnoses.current = referral.diagnoses;
      setSavedId(referral.id);
    }
    // Only a different referral, or a status change, replaces what is on the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referral?.id, referral?.status, reset]);

  const specialty = useWatch({ control, name: 'specialty' });
  const recipientName = useWatch({ control, name: 'recipientName' });
  const recipientContactId = useWatch({ control, name: 'recipientContactId' });
  const recipientFax = useWatch({ control, name: 'recipientFax' });
  const recipientEmail = useWatch({ control, name: 'recipientEmail' });
  const earlierDocuments = useWatch({ control, name: 'earlierDocuments' });
  const includeDocuments = useWatch({ control, name: 'includeDocuments' });

  const contactFields = useContactFields({
    organizationName: 'recipientName',
    fax: 'recipientFax',
    email: 'recipientEmail',
    phone: 'recipientPhone',
  });
  const handleSelect = (contact: AddressBookContact): void => {
    contactFields.onSelect(contact);
    const name = contact.organizationName || addressBookContactLabel(contact);
    pickedName.current = name;
    setValue('recipientName', name, { shouldDirty: true });
    setValue('recipientContactId', contact.id, { shouldDirty: true });
  };

  useEffect(() => {
    if (recipientContactId && recipientName !== pickedName.current) {
      setValue('recipientContactId', '');
      setValue('recipientFax', '');
      setValue('recipientEmail', '');
      setValue('recipientPhone', '');
    }
  }, [recipientName, recipientContactId, setValue]);

  const finished = !!referral && !isReferralOpen(referral.status);
  const editable = !referral || isReferralEditable(referral.status);
  const busy = saveMutation.isPending || statusMutation.isPending;
  const disabled = !editable || busy;
  const hasRecipient = !!recipientContactId;
  const hasVisit = !!(encounterId ?? referral?.encounterId);
  const sendBlocked = sendBlockedReason(hasRecipient ? { fax: recipientFax, email: recipientEmail } : undefined);
  const canSend = !sendBlocked;
  const visitAppointmentId = appointmentId ?? referral?.appointmentId;
  const specialtySelectOptions = getSpecialtyTransferSelectOptions(specialtyOptions);

  const asksAvailability = hasVisit && editable && !!visitAppointmentId;
  const { data: packetPreview, isPending: availabilityPending } = useDocumentPacketPreview(
    visitAppointmentId ? { appointmentId: visitAppointmentId } : undefined,
    hasVisit && editable
  );
  const availabilityLoading = asksAvailability && availabilityPending;
  const cannotSave = busy || availabilityLoading;
  const sendsDischargeSummary = includeDocuments.includes('discharge-summary');
  const unavailableDocuments = useMemo(
    () =>
      new Map(
        (packetPreview?.documents ?? []).flatMap((document) => {
          const kind = PACKET_DOCUMENT_ORDER.find((item) => item === document.kind);
          const inSummary = document.unavailableReason === PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON;
          return kind && !document.available && !document.title && (!inSummary || sendsDischargeSummary)
            ? [[kind, document.unavailableReason || PACKET_DOCUMENT_UNAVAILABLE_REASONS[kind]] as const]
            : [];
        })
      ),
    [packetPreview?.documents, sendsDischargeSummary]
  );

  const save = async (values: ReferralFormValues): Promise<ReferralDTO | undefined> => {
    if (values.recipientName.trim() && !values.recipientContactId) {
      setError('recipientName', { message: RECIPIENT_ERROR });
      return undefined;
    }
    try {
      const { referral: saved } = await saveMutation.mutateAsync(
        toSaveReferralInput(values, {
          patientId,
          encounterId,
          referralId: savedId,
          unavailableDocuments: [...unavailableDocuments.keys()],
        })
      );
      if (draftEncounterId) clearDraft(draftEncounterId);
      const addedDiagnoses = saved.diagnoses.filter(
        ({ code }) => !savedDiagnoses.current.some((diagnosis) => diagnosis.code === code)
      );
      savedDiagnoses.current = saved.diagnoses;
      setSavedId(saved.id);
      reset(toReferralFormValues(saved, true, specialtyOptions));
      pickedName.current = saved.recipient?.name ?? '';
      if (addedDiagnoses.length) onDiagnosesAdded?.(addedDiagnoses);
      return saved;
    } catch (error) {
      console.error(error);
      enqueueSnackbar(SAVE_ERROR, { variant: 'error' });
      return undefined;
    }
  };

  const handleClearForm = (): void => {
    clearDraft(draftEncounterId);
    pickedName.current = '';
    reset(toReferralFormValues(undefined, hasVisit, specialtyOptions));
  };

  const handleDiscard = (): void => {
    if (draftEncounterId) clearDraft(draftEncounterId);
    onDiscard?.();
  };

  const onSave = handleSubmit(async (values) => {
    const saved = await save(values);
    if (saved) onSaved?.(saved);
  });

  const onPreview = (event: BaseSyntheticEvent): void => {
    let saved: ReferralDTO | undefined;
    void printReferralForm(async () => {
      await handleSubmit(async (values) => {
        saved = await save(values);
      })(event);
      return saved?.id;
    }).then(() => {
      if (saved) onSaved?.(saved);
    });
  };

  const onSendNow = handleSubmit(async (values) => {
    const saved = await save(values);
    if (!saved) return;
    onSaved?.(saved);
    onSendFax?.(saved.id);
  });

  const onGivenToPatient = handleSubmit(async (values) => {
    const saved = await save(values);
    if (!saved) return;
    try {
      const { referral: updated } = await statusMutation.mutateAsync({
        action: 'given-to-patient',
        referralId: saved.id,
      });
      onSaved?.(updated);
    } catch (error) {
      console.error(error);
      enqueueSnackbar('Failed to update the referral. Please try again.', { variant: 'error' });
    }
  });

  const onCancelReferral = async (): Promise<void> => {
    if (!savedId) return;
    const { referral: updated } = await statusMutation.mutateAsync({ action: 'cancel', referralId: savedId });
    onSaved?.(updated);
  };

  const onPrint = (): void => {
    if (savedId) void printReferralForm(savedId);
  };

  const deliveryTexts = referral ? deliveryStatusTexts(referral) : [];

  return (
    <>
      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }} data-testid={dataTestIds.referrals.form}>
        {hasReferralDraft && (
          <UnsavedDraftWarning
            message={
              draftNavigatedAway
                ? 'Your previously entered data has been restored. Click "Clear Form" to start fresh.'
                : 'You have a referral in progress. Your draft will be saved.'
            }
          />
        )}
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <Box sx={{ minWidth: 220 }}>
            <FormTextField
              name="specialty"
              control={control}
              rules={{ required: 'Specialty is required' }}
              select
              variant="outlined"
              size="small"
              label="Specialty"
              disabled={disabled}
              data-testid={dataTestIds.referrals.specialty}
            >
              {specialtySelectOptions.map((option) => (
                <MenuItem key={option} value={option}>
                  {option}
                </MenuItem>
              ))}
            </FormTextField>
          </Box>
          {specialty === OTHER_SPECIALTY_TRANSFER_OPTION && (
            <Box sx={{ minWidth: 220 }}>
              <FormTextField
                name="specialtyOther"
                control={control}
                rules={{ validate: requiredText('Enter the specialty') }}
                variant="outlined"
                size="small"
                label="Other specialty"
                disabled={disabled}
                inputProps={{ 'data-testid': dataTestIds.referrals.specialtyOther }}
              />
            </Box>
          )}
          <Box sx={{ flexGrow: 1, minWidth: 260 }}>
            {!editable ? (
              <TextField
                size="small"
                fullWidth
                label="Recipient (optional)"
                value={recipientName}
                disabled
                data-testid={dataTestIds.referrals.recipient}
              />
            ) : (
              <AddressBookPicker
                name="recipientName"
                label="Recipient (optional)"
                tag={specialtyTag(specialty)}
                onSelect={handleSelect}
                toContact={contactFields.toContact}
                dataTestId={dataTestIds.referrals.recipient}
              />
            )}
          </Box>
          {hasRecipient && (
            <Box sx={{ minWidth: 200 }}>
              <PhoneInput
                name="recipientFax"
                label="Fax"
                disabled={disabled}
                helperText={
                  recipientFax ? undefined : 'None on file. The number here is the one this referral faxes to.'
                }
                dataTestId={dataTestIds.referrals.recipientFax}
              />
            </Box>
          )}
        </Box>

        <FormTextField
          name="reason"
          control={control}
          rules={{ validate: requiredText('Reason for referral is required') }}
          variant="outlined"
          size="small"
          multiline
          minRows={2}
          label="Reason for referral"
          disabled={disabled}
          inputProps={{ 'data-testid': dataTestIds.referrals.reason }}
        />

        <Controller
          name="diagnoses"
          control={control}
          render={({ field: { value, onChange } }) => (
            <ReferralDiagnosesField
              value={value}
              onChange={onChange}
              quickPicks={diagnosisQuickPicks}
              disabled={disabled}
              dataTestId={dataTestIds.referrals.diagnoses}
            />
          )}
        />

        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <Box sx={{ minWidth: 160 }}>
            <FormTextField
              name="urgency"
              control={control}
              select
              variant="outlined"
              size="small"
              label="Urgency"
              disabled={disabled}
              data-testid={dataTestIds.referrals.urgency}
            >
              {REFERRAL_URGENCIES.map((option) => (
                <MenuItem key={option} value={option}>
                  {REFERRAL_URGENCY_LABELS[option]}
                </MenuItem>
              ))}
            </FormTextField>
          </Box>
          <Box sx={{ minWidth: 220 }}>
            <FormTextField
              name="whatIsAsked"
              control={control}
              select
              variant="outlined"
              size="small"
              label="What is asked"
              disabled={disabled}
              data-testid={dataTestIds.referrals.whatIsAsked}
            >
              {REFERRAL_ASKS.map((option) => (
                <MenuItem key={option} value={option}>
                  {REFERRAL_ASK_LABELS[option]}
                </MenuItem>
              ))}
            </FormTextField>
          </Box>
          <Box sx={{ minWidth: 180 }}>
            <FormTextField
              name="whoSchedules"
              control={control}
              select
              variant="outlined"
              size="small"
              label="Who schedules"
              disabled={disabled}
              data-testid={dataTestIds.referrals.whoSchedules}
            >
              {REFERRAL_SCHEDULERS.map((option) => (
                <MenuItem key={option} value={option}>
                  {REFERRAL_SCHEDULER_LABELS[option]}
                </MenuItem>
              ))}
            </FormTextField>
          </Box>
          <Box sx={{ minWidth: 220 }}>
            <FormTextField
              name="priorAuthorizationNeeded"
              control={control}
              select
              variant="outlined"
              size="small"
              label="Prior authorization needed"
              slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
              disabled={disabled}
              data-testid={dataTestIds.referrals.priorAuthorizationNeeded}
            >
              {PRIOR_AUTHORIZATION_OPTIONS.map(({ value, label }) => (
                <MenuItem key={label} value={value}>
                  {label}
                </MenuItem>
              ))}
            </FormTextField>
          </Box>
          {hasRecipient && (
            <Controller
              name="responseRequested"
              control={control}
              render={({ field: { value, onChange } }) => (
                <FormControlLabel
                  label="Response requested"
                  control={
                    <Checkbox
                      checked={value}
                      onChange={onChange}
                      disabled={disabled}
                      data-testid={dataTestIds.referrals.responseRequested}
                    />
                  }
                />
              )}
            />
          )}
        </Box>

        {hasVisit && (
          <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <UppercaseCaptionTypography sx={{ width: 120 }}>This visit</UppercaseCaptionTypography>
            <Controller
              name="includeDocuments"
              control={control}
              render={({ field: { value, onChange } }) =>
                availabilityLoading ? (
                  <Skeleton
                    variant="rounded"
                    height={42}
                    sx={{ flex: 1, maxWidth: 760 }}
                    data-testid={dataTestIds.referrals.includeDocumentsLoading}
                  />
                ) : (
                  <>
                    {PACKET_DOCUMENT_ORDER.map((kind) => {
                      const unavailableReason = unavailableDocuments.get(kind);
                      const unavailable = unavailableDocuments.has(kind);
                      return (
                        <Tooltip key={kind} title={unavailableReason ?? ''}>
                          <span>
                            <FormControlLabel
                              label={PACKET_DOCUMENT_LABELS[kind]}
                              control={
                                <Checkbox
                                  checked={value.includes(kind) && !unavailable}
                                  disabled={disabled || unavailable}
                                  onChange={(event) =>
                                    onChange(
                                      event.target.checked
                                        ? PACKET_DOCUMENT_ORDER.filter((item) => item === kind || value.includes(item))
                                        : value.filter((item) => item !== kind)
                                    )
                                  }
                                  data-testid={dataTestIds.referrals.includeDocument(kind)}
                                />
                              }
                            />
                          </span>
                        </Tooltip>
                      );
                    })}
                  </>
                )
              }
            />
          </Box>
        )}

        {(editable || earlierDocuments.length > 0) && (
          <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
            <UppercaseCaptionTypography sx={{ width: 120, flexShrink: 0, pt: 0.75 }}>
              {hasVisit ? 'Earlier visits' : 'Documents'}
            </UppercaseCaptionTypography>
            <Controller
              name="earlierDocuments"
              control={control}
              render={({ field: { value, onChange } }) => (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
                  {value.map((document) => (
                    <Chip
                      key={document.id}
                      variant="outlined"
                      label={earlierDocumentLabel(document)}
                      onDelete={
                        disabled ? undefined : () => onChange(value.filter((chosen) => chosen.id !== document.id))
                      }
                      data-testid={dataTestIds.referrals.earlierDocument(document.id)}
                    />
                  ))}
                  {!disabled && (
                    <Button
                      variant="text"
                      onClick={() => setPickingDocuments(true)}
                      sx={{ textTransform: 'none' }}
                      data-testid={dataTestIds.referrals.addEarlierDocumentsButton}
                    >
                      {hasVisit ? '+ Add from earlier visits' : '+ Add from visits'}
                    </Button>
                  )}
                  {pickingDocuments && (
                    <ReferralDocumentsPickerDialog
                      patientId={patientId}
                      encounterId={encounterId ?? referral?.encounterId}
                      selected={value}
                      onClose={() => setPickingDocuments(false)}
                      onAdd={(documents) => {
                        onChange(documents);
                        setPickingDocuments(false);
                      }}
                    />
                  )}
                </Box>
              )}
            />
          </Box>
        )}

        <FormTextField
          name="notesToRecipient"
          control={control}
          variant="outlined"
          size="small"
          multiline
          rows={3}
          label="Notes to the recipient"
          disabled={disabled}
          inputProps={{ 'data-testid': dataTestIds.referrals.notes }}
        />

        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <Stack sx={{ flexGrow: 1 }} spacing={0.5}>
            {referral && (
              <Typography variant="body2" color="text.secondary">
                Created {formatDateForDisplay(referral.createdAt)} by {referral.referringProvider.name}
              </Typography>
            )}
            {deliveryTexts.map((text) => (
              <Typography key={text} variant="body2" color="text.secondary">
                {text}
              </Typography>
            ))}
            {referral?.givenToPatientAt && (
              <Typography variant="body2" color="text.secondary">
                Given to patient {formatDateForDisplay(referral.givenToPatientAt)}
                {referral.givenToPatientBy?.name ? ` by ${referral.givenToPatientBy.name}` : ''}
              </Typography>
            )}
            {finished && referral && (
              <Typography variant="body2" color="text.secondary">
                {REFERRAL_STATUS_LABELS[referral.status]}
                {referral.closedAt ? ` ${formatDateForDisplay(referral.closedAt)}` : ''}
                {referral.closedBy?.name ? ` by ${referral.closedBy.name}` : ''}
                {referral.closeReason ? `: ${REFERRAL_CLOSE_REASON_LABELS[referral.closeReason]}` : ''}
                {referral.outcome ? ` — ${referral.outcome}` : ''}
              </Typography>
            )}
          </Stack>

          {savedId && !finished && (
            <>
              <RoundedButton
                color="error"
                disabled={busy}
                onClick={() => setClosing(true)}
                data-testid={dataTestIds.referrals.closeButton}
              >
                Close
              </RoundedButton>
              <RoundedButton
                color="error"
                disabled={busy}
                onClick={() => {
                  void confirmDestructive({
                    title: 'Cancel this referral?',
                    body: 'The referral is taken off the list and nothing is sent.',
                    confirmLabel: 'Cancel Referral',
                    // "Cancel" beside "Cancel Referral" would read as the same action.
                    cancelLabel: 'Keep Referral',
                  }).then(async (confirmed) => {
                    if (!confirmed) return;
                    try {
                      await onCancelReferral();
                    } catch (error: unknown) {
                      console.error(error);
                      enqueueSnackbar('Failed to cancel the referral. Please try again.', { variant: 'error' });
                    }
                  });
                }}
                data-testid={dataTestIds.referrals.cancelButton}
              >
                Cancel
              </RoundedButton>
            </>
          )}
          {!editable && savedId ? (
            <RoundedButton onClick={onPrint} data-testid={dataTestIds.referrals.printLink}>
              Print form
            </RoundedButton>
          ) : (
            <>
              {!savedId && onDiscard && (
                <RoundedButton disabled={busy} onClick={handleDiscard}>
                  Discard
                </RoundedButton>
              )}
              {hasReferralDraft && (
                <RoundedButton
                  disabled={busy}
                  onClick={handleClearForm}
                  data-testid={dataTestIds.referrals.clearFormButton}
                >
                  Clear Form
                </RoundedButton>
              )}
              <RoundedButton
                disabled={cannotSave}
                onClick={onPreview}
                data-testid={dataTestIds.referrals.previewButton}
              >
                Preview form
              </RoundedButton>
              <RoundedButton
                loading={saveMutation.isPending}
                disabled={cannotSave}
                onClick={onSave}
                data-testid={dataTestIds.referrals.saveButton}
              >
                Save
              </RoundedButton>
              <ButtonGroup variant="contained" sx={{ boxShadow: 'none' }}>
                <Tooltip title={sendBlocked}>
                  <span>
                    <Button
                      variant="contained"
                      disabled={cannotSave || !canSend}
                      onClick={onSendNow}
                      data-testid={dataTestIds.referrals.sendFaxButton}
                      sx={{ borderRadius: '100px', textTransform: 'none' }}
                    >
                      Send
                    </Button>
                  </span>
                </Tooltip>
                <Button
                  variant="contained"
                  size="small"
                  disabled={cannotSave}
                  onClick={(event) => setSendMenuAnchor(event.currentTarget)}
                  data-testid={dataTestIds.referrals.sendMenuButton}
                  sx={{ borderRadius: '100px' }}
                >
                  <ArrowDropDownIcon fontSize="small" />
                </Button>
              </ButtonGroup>
              <Menu anchorEl={sendMenuAnchor} open={!!sendMenuAnchor} onClose={() => setSendMenuAnchor(null)}>
                <MenuItem
                  onClick={() => {
                    setSendMenuAnchor(null);
                    void onGivenToPatient();
                  }}
                  data-testid={dataTestIds.referrals.givenToPatientButton}
                >
                  Add to discharge paperwork
                </MenuItem>
              </Menu>
              {savedId && !canSend && (
                <Link
                  component="button"
                  type="button"
                  onClick={onPrint}
                  sx={{ fontSize: 14 }}
                  data-testid={dataTestIds.referrals.printLink}
                >
                  Print form
                </Link>
              )}
            </>
          )}
        </Box>
      </Box>

      {closing && savedId && (
        <CloseReferralDialog
          referralId={savedId}
          onClose={() => {
            setClosing(false);
          }}
        />
      )}
    </>
  );
};
