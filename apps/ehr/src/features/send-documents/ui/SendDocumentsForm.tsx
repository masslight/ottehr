import AddIcon from '@mui/icons-material/Add';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  Stack,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import { FC } from 'react';
import { Controller, FormProvider, useFieldArray, useForm } from 'react-hook-form';
import { dataTestIds } from 'src/constants/data-test-ids';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import {
  DOCUMENT_PACKET_MAX_VISITS,
  DocumentPacketSource,
  GetDocumentPacketPreviewOutput,
} from 'utils/lib/types/api/document-packet.types';
import { documentLabelGroups, hasNothingToSend } from '../model/documents';
import { buildDefaultFormValues } from '../model/form';
import { applySaveAsPcp, canAddRecipient, canSend, emptyRecipient } from '../model/recipients';
import { PacketDocumentListItem } from '../model/selected-documents';
import { PacketVisitOption, SendDocumentsFormValues } from '../model/types';
import { RecipientFields } from './RecipientFields';
import { SelectedDocumentsList } from './SelectedDocumentsList';

/** Docs-table sends email the original files as one zip instead of the faxed PDF. */
const ZIP_EMAIL_NOTE = 'The recipient gets a link to download the selected files as a .zip archive.';

interface SendDocumentsFormProps {
  /** Only a single-visit or referral packet has a document checklist; other sources send a fixed set. */
  preview?: GetDocumentPacketPreviewOutput;
  /** Absent for callers that predate sources; treated as the original single-visit flow. */
  sourceType?: DocumentPacketSource['type'];
  /** The number the packet is sent from. Omitted from the dialog when it cannot be resolved. */
  senderFaxNumber?: string;
  /** When given, the user picks which visits to fax; shown only when there is more than one. */
  visits?: PacketVisitOption[];
  /** The files being sent (Docs-table sends), listed above the recipients. */
  documents?: PacketDocumentListItem[];
  isSending: boolean;
  onSubmit: (values: SendDocumentsFormValues) => void;
  /** The `id` of the `<form>`: the dialog's Send Documents button, which lives in the dialog footer, submits it. */
  formId: string;
}

export const SendDocumentsForm: FC<SendDocumentsFormProps> = ({
  preview,
  sourceType,
  senderFaxNumber,
  visits,
  documents,
  isSending,
  onSubmit,
  formId,
}) => {
  const theme = useTheme();

  const methods = useForm<SendDocumentsFormValues>({
    mode: 'onChange',
    defaultValues: buildDefaultFormValues(preview, visits),
  });
  const { control, watch, getValues, handleSubmit } = methods;
  const recipientsArray = useFieldArray({ control, name: 'recipients' });

  const recipients = watch('recipients');
  const selectedAppointmentIds = watch('selectedAppointmentIds') ?? [];
  // A single visit is sent without asking; the picker only earns its space when there is a choice.
  const showVisitPicker = (visits?.length ?? 0) > 1;
  const visitSelectionValid = !visits?.length || selectedAppointmentIds.length > 0;
  const tooManyVisits = selectedAppointmentIds.length > DOCUMENT_PACKET_MAX_VISITS;
  const { included, excluded } = documentLabelGroups(preview?.documents ?? []);
  const isReferral = sourceType === 'referral';
  // Only a selection from the Docs table is emailed as a zip; every other source emails the PDF.
  const emailsZip = sourceType === 'documents';
  const managesPcp = Boolean(preview) && !isReferral;
  const sendEnabled =
    canSend(recipients, preview ? included.length > 0 : true) && visitSelectionValid && !tooManyVisits;

  // The Send Documents button is never disabled for incomplete input. A submit first lets the fields show
  // their own errors (`handleSubmit`), and is then dropped here while anything else is missing; the
  // visit picker already says what, under its checkboxes.
  const canSendNow = sendEnabled && !(preview ? hasNothingToSend(preview.documents) : false);
  const submitIfComplete = (values: SendDocumentsFormValues): void => {
    if (canSendNow) onSubmit(values);
  };

  const documentsTooltip = (
    <Box>
      {included.length > 0 ? (
        <>
          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
            Included
          </Typography>
          {included.map((label) => (
            <Typography key={label} variant="caption" sx={{ display: 'block' }}>
              • {label}
            </Typography>
          ))}
        </>
      ) : (
        <Typography variant="caption" sx={{ display: 'block' }}>
          No documents to send for this visit yet.
        </Typography>
      )}
      {excluded.length > 0 && (
        <>
          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block', mt: included.length > 0 ? 1 : 0 }}>
            Not documented yet
          </Typography>
          {excluded.map((label) => (
            <Typography key={label} variant="caption" sx={{ display: 'block', opacity: 0.7 }}>
              • {label}
            </Typography>
          ))}
        </>
      )}
    </Box>
  );

  return (
    <FormProvider {...methods}>
      <form id={formId} onSubmit={handleSubmit(submitIfComplete)}>
        {preview && (
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 2 }}>
            <Typography>
              {isReferral ? 'Send the referral form and its documents' : 'Send all visit-related documents'}
            </Typography>
            <Tooltip title={documentsTooltip} placement="top">
              <InfoOutlinedIcon fontSize="small" sx={{ color: theme.palette.text.secondary }} />
            </Tooltip>
          </Stack>
        )}

        {documents && documents.length > 0 && <SelectedDocumentsList documents={documents} />}

        {showVisitPicker && (
          <>
            <Typography variant="subtitle1" sx={{ color: theme.palette.primary.dark, fontWeight: 600, mb: 1 }}>
              Select Visits
            </Typography>
            <Controller
              name="selectedAppointmentIds"
              control={control}
              render={({ field }) => (
                <FormGroup sx={{ mb: 2 }}>
                  {visits?.map((visit) => (
                    <FormControlLabel
                      key={visit.appointmentId}
                      label={visit.label}
                      control={
                        <Checkbox
                          checked={(field.value ?? []).includes(visit.appointmentId)}
                          data-testid={`${dataTestIds.sendDocumentsDialog.visitCheckbox}-${visit.appointmentId}`}
                          onChange={(event) =>
                            field.onChange(
                              event.target.checked
                                ? [...(field.value ?? []), visit.appointmentId]
                                : (field.value ?? []).filter((id: string) => id !== visit.appointmentId)
                            )
                          }
                        />
                      }
                    />
                  ))}
                  {!visitSelectionValid && <FormHelperText error>Select at least one visit</FormHelperText>}
                  {tooManyVisits && (
                    <FormHelperText
                      error
                    >{`A fax can carry at most ${DOCUMENT_PACKET_MAX_VISITS} visits`}</FormHelperText>
                  )}
                </FormGroup>
              )}
            />
          </>
        )}

        <Typography variant="subtitle1" sx={{ color: theme.palette.primary.dark, fontWeight: 600, mb: 2 }}>
          Recipient Information
        </Typography>

        {recipientsArray.fields.map((field, index) => (
          <RecipientFields
            key={field.id}
            index={index}
            isPcp={Boolean(recipients[index]?.saveAsPcp)}
            // Only a single-visit preview offers PCP management. The record holds exactly one PCP,
            // so selecting one recipient clears the flag from the others.
            onSaveAsPcpChange={
              managesPcp
                ? (value) => recipientsArray.replace(applySaveAsPcp(getValues('recipients'), index, value))
                : undefined
            }
            onRemove={index > 0 ? () => recipientsArray.remove(index) : undefined}
            emailNote={emailsZip ? ZIP_EMAIL_NOTE : undefined}
          />
        ))}

        <Box>
          <Button
            variant="text"
            startIcon={<AddIcon fontSize="small" />}
            onClick={() => recipientsArray.append(emptyRecipient())}
            disabled={!canAddRecipient(recipients)}
            sx={{ textTransform: 'none', fontWeight: 500 }}
            data-testid={dataTestIds.sendDocumentsDialog.addRecipient}
          >
            Add Recipient
          </Button>
        </Box>

        {/* Not editable: every fax leaves from the practice's one configured number. It sits at the end
            as a footnote so it doesn't compete with the fields the user actually fills in. */}
        {senderFaxNumber && (
          <Typography
            variant="body2"
            sx={{ color: theme.palette.text.secondary, mt: 1 }}
            data-testid={dataTestIds.sendDocumentsDialog.senderFax}
          >
            Sender fax number: {formatPhoneNumberDisplay(senderFaxNumber)}
          </Typography>
        )}

        {/* The visible Send Documents button is in the dialog footer, outside this form. This one keeps Enter
            in a field submitting the form, under the same conditions as that button. */}
        <button type="submit" hidden disabled={isSending} />
      </form>
    </FormProvider>
  );
};
