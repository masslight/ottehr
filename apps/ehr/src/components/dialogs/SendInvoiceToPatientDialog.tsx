import { Alert, Box, Grid, Skeleton, TextField, Typography } from '@mui/material';
import { useEditor } from '@tiptap/react';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { BasicDatePicker } from 'src/components/form/DatePicker';
import { TemplateEditorField, textToTiptapContent } from 'src/components/template-editor-field/TemplateEditorField';
import { useGetInvoiceConfigQuery } from 'src/rcm/state/invoice-config/invoice-config.queries';
import { buildInvoicePlaceholders, parseInvoiceConfigFromQR } from 'utils/lib/helpers/rcm/invoice-config';
import { parseInvoiceTaskInput } from 'utils/lib/helpers/tasks/invoices-tasks';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { InvoiceablePatientReport, InvoiceTaskInput } from 'utils/lib/types/api/invoicing.types';
import { REQUIRED_FIELD_ERROR_MESSAGE } from 'utils/lib/validation/constants';
import { AppDialog } from './AppDialog';

// ---------------------------------------------------------------------------
// Form types
// ---------------------------------------------------------------------------

export interface SendInvoiceFormData {
  amount: number;
  dueDate: string;
  memo: string;
  smsTextMessage: string;
}

interface SendInvoiceToPatientDialogProps {
  title: string;
  modalOpen: boolean;
  handleClose: () => void;
  onSubmit: (taskId: string, prefilledInvoiceInfo: InvoiceTaskInput) => Promise<void>;
  submitButtonName: string;
  report?: InvoiceablePatientReport;
}

// ---------------------------------------------------------------------------
// Main dialog
// ---------------------------------------------------------------------------

export default function SendInvoiceToPatientDialog({
  title,
  modalOpen,
  handleClose,
  onSubmit,
  submitButtonName,
  report,
}: SendInvoiceToPatientDialogProps): ReactElement {
  const [disableAllFields, setDisableAllFields] = useState(true);
  const { data: configData } = useGetInvoiceConfigQuery();

  const {
    control,
    watch,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SendInvoiceFormData>({
    mode: 'onBlur',
  });

  const { visitDate, location, patient, task, responsibleParty } = report ?? {};

  const smsEditorRef = useRef<ReturnType<typeof useEditor> | null>(null);
  const memoEditorRef = useRef<ReturnType<typeof useEditor> | null>(null);

  // Build preview values from real report data + current form values
  const previewValues = useMemo<Record<string, string>>(() => {
    const amount = watch('amount');
    const dueDate = watch('dueDate');
    const PLACEHOLDER_FALLBACKS: Record<string, string> = {
      'patient-full-name': '[Patient Name]',
      location: '[Location]',
      'visit-date': '[Visit Date]',
      'due-date': '[Due Date]',
      amount: '[Amount]',
      'invoice-link': 'https://example.com/invoice-link',
      'patient-portal-link': 'https://example.com/patient-portal',
    };
    return buildInvoicePlaceholders(
      {
        patientFullName: patient?.fullName,
        clinic: BRANDING_CONFIG.projectName,
        location: location ?? undefined,
        visitDate: visitDate ?? undefined,
        dueDate: dueDate ?? undefined,
        amountCents: amount ? Math.round(Number(amount) * 100) : undefined,
      },
      PLACEHOLDER_FALLBACKS
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patient?.fullName, location, visitDate, watch('amount'), watch('dueDate')]);

  // Pre-fill form when task data + config arrive
  useEffect(() => {
    if (!task) return;
    try {
      const invoiceTaskInput = parseInvoiceTaskInput(task);
      if (!invoiceTaskInput) return;

      const config = parseInvoiceConfigFromQR(configData?.questionnaireResponse);

      const { amountCents } = invoiceTaskInput;
      const dueDays = config.dueDaysFromGeneration;
      const dueDate = DateTime.now().plus({ days: dueDays }).toISODate();
      const smsTemplate = config.defaultSmsTemplate;
      const memoTemplate = config.defaultInvoiceMemo;

      reset({
        amount: (amountCents ?? 0) / 100,
        dueDate: dueDate,
        memo: memoTemplate,
        smsTextMessage: smsTemplate,
      });

      // Sync Tiptap editors
      smsEditorRef.current?.commands.setContent(textToTiptapContent(smsTemplate));
      memoEditorRef.current?.commands.setContent(textToTiptapContent(memoTemplate));

      setDisableAllFields(false);
    } catch {
      /* empty */
    }
  }, [task, reset, configData]);

  const handleSubmitWrapped = (data: SendInvoiceFormData): void => {
    if (task && task?.id) {
      setDisableAllFields(true);
      void onSubmit(task.id, {
        dueDate: data.dueDate,
        memo: data.memo,
        smsTextMessage: data.smsTextMessage,
        amountCents: Math.round(data.amount * 100),
      });
    } else enqueueSnackbar('Error sending invoice', { variant: 'error' });
  };

  return (
    <AppDialog
      variant="form"
      size="m"
      open={modalOpen}
      onClose={handleClose}
      // This dialog never closed on Esc or a backdrop click, which would discard what was entered.
      disableOutsideClose
      title={title}
      // The fields' own rules report what is missing or invalid, under each field.
      onSubmit={(e) => void handleSubmit(handleSubmitWrapped)(e)}
      primary={{
        label: submitButtonName,
        loading: isSubmitting,
        // Neither can be fixed here: the invoice is still loading or already being sent, or the
        // responsible party has no email on file (the alert below says so).
        disabled: disableAllFields || !responsibleParty?.email,
      }}
    >
      {report !== undefined ? (
        <Box>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">
              Patient
            </Typography>
            <Typography sx={{ fontWeight: 600, mb: 0.5 }}>{patient?.fullName}</Typography>
            <Box sx={{ flexDirection: 'row', display: 'flex' }}>
              <Typography variant="body2">{patient?.dob}</Typography>
              <Typography variant="body2" sx={{ pl: 2 }}>
                {patient?.gender}
              </Typography>
              <Typography variant="body2" sx={{ pl: 2 }}>
                {patient?.phoneNumber}
              </Typography>
            </Box>
          </Box>

          <Box sx={{ mt: 2, mb: 3 }}>
            <Typography variant="subtitle2" color="text.secondary">
              Responsible party name
            </Typography>
            <Typography sx={{ fontWeight: 600, mb: 0.5 }}>{responsibleParty?.fullName}</Typography>
            <Box sx={{ flexDirection: 'row', display: 'flex' }}>
              {responsibleParty?.email ? (
                <Typography variant="body2">{responsibleParty.email}</Typography>
              ) : (
                <Typography variant="body2" color="text.disabled">
                  Doesn&apos;t have email
                </Typography>
              )}
              <Typography variant="body2" sx={{ pl: 2 }}>
                {responsibleParty?.phoneNumber}
              </Typography>
            </Box>
          </Box>
        </Box>
      ) : (
        <Skeleton variant="rectangular" animation="wave" />
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}>
          <Controller
            name="amount"
            control={control}
            rules={{
              required: REQUIRED_FIELD_ERROR_MESSAGE,
              min: { value: 0.01, message: 'Amount must be greater than 0' },
            }}
            render={({ field }) => (
              <TextField
                {...field}
                fullWidth
                type="number"
                label="Amount, $"
                error={!!errors.amount}
                helperText={errors.amount?.message}
                required
                disabled={disableAllFields}
              />
            )}
          />
        </Grid>

        <Grid item xs={12} sm={6}>
          <BasicDatePicker
            name="dueDate"
            label="Due date"
            variant="outlined"
            control={control}
            rules={{
              required: REQUIRED_FIELD_ERROR_MESSAGE,
              validate: (value: string) => {
                if (!value) return true;
                return (
                  DateTime.fromISO(value).startOf('day') > DateTime.now().startOf('day') ||
                  'Invoice Due Date must be in the future'
                );
              },
            }}
            component="Picker"
            disabled={disableAllFields}
            minDate={DateTime.now().plus({ days: 1 }).toISODate() ?? undefined}
          />
        </Grid>

        <Grid item xs={12}>
          <Controller
            name="smsTextMessage"
            control={control}
            rules={{ required: REQUIRED_FIELD_ERROR_MESSAGE }}
            disabled={disableAllFields}
            render={({ field, fieldState }) => (
              <TemplateEditorField
                label="SMS message"
                value={field.value ?? ''}
                onChange={field.onChange}
                editorRef={smsEditorRef}
                previewValues={previewValues}
                disabled={disableAllFields}
                required
                error={!!fieldState.error}
                helperText={fieldState.error?.message}
              />
            )}
          />
        </Grid>

        <Grid item xs={12}>
          <Controller
            name="memo"
            control={control}
            rules={{ required: REQUIRED_FIELD_ERROR_MESSAGE }}
            disabled={disableAllFields}
            render={({ field, fieldState }) => (
              <TemplateEditorField
                label="Invoice memo"
                value={field.value ?? ''}
                onChange={field.onChange}
                editorRef={memoEditorRef}
                previewValues={previewValues}
                disabled={disableAllFields}
                required
                error={!!fieldState.error}
                helperText={fieldState.error?.message}
              />
            )}
          />
        </Grid>
      </Grid>

      {!responsibleParty?.email && (
        <Alert severity="error" sx={{ mt: 2 }}>
          Invoice cannot be sent — the responsible party does not have an email address on file.
        </Alert>
      )}
    </AppDialog>
  );
}
