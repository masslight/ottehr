import { Alert, Box, CircularProgress } from '@mui/material';
import { FC, useId } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { UseSendDocumentsResult } from '../hooks/useSendDocuments';
import { hasNothingToSend } from '../model/documents';
import { PacketDocumentListItem } from '../model/selected-documents';
import { PacketVisitOption } from '../model/types';
import { SendDocumentsForm } from './SendDocumentsForm';

interface SendDocumentsDialogProps {
  controller: UseSendDocumentsResult;
  /** Names what is being sent, in sentence case, e.g. "Send medical record". Defaults to the plain send title. */
  title?: string;
  /** When given, the user picks which of these visits to send. */
  visits?: PacketVisitOption[];
  /** The files being sent, listed at the top; excluded ones are shown greyed out. */
  documents?: PacketDocumentListItem[];
}

/** Dialog shell: shows the loading/error/empty states, and mounts the form once the preview has loaded. */
export const SendDocumentsDialog: FC<SendDocumentsDialogProps> = ({
  controller,
  title = 'Send documents',
  visits,
  documents,
}) => {
  const { preview } = controller;
  const nothingToSend = Boolean(preview) && hasNothingToSend(preview!.documents);
  // Sources without a document checklist have nothing to wait for, so the form mounts immediately.
  const showForm = preview ? !nothingToSend : !controller.isLoadingPreview && !controller.previewError;

  const formId = useId();

  return (
    <AppDialog
      variant="form"
      size="s"
      open={controller.isOpen}
      onClose={controller.close}
      title={title}
      data-testid={dataTestIds.sendDocumentsDialog.root}
      // The buttons belong to the form, so the loading / error / empty states have none, only the ✕.
      dismiss={showForm ? { 'data-testid': dataTestIds.sendDocumentsDialog.cancelButton } : undefined}
      primary={
        showForm
          ? {
              label: 'Send Documents',
              onClick: () => (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit(),
              // Not `loading`: that would lock the dialog, and closing it while the documents are still being
              // queued is allowed (the job carries on in the background). Incomplete input does not disable
              // the button: the form shows what is missing when it is submitted.
              disabled: controller.isSending,
              startIcon: controller.isSending ? <CircularProgress size={16} color="inherit" /> : undefined,
              'data-testid': dataTestIds.sendDocumentsDialog.sendButton,
            }
          : undefined
      }
    >
      {controller.isLoadingPreview && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      )}

      {controller.previewError && (
        <Alert severity="error">Could not load the documents for this visit. Close the dialog and try again.</Alert>
      )}

      {preview && nothingToSend && <Alert severity="info">There are no documents to send for this visit yet.</Alert>}

      {showForm && (
        <SendDocumentsForm
          preview={preview}
          sourceType={controller.sourceType}
          senderFaxNumber={controller.senderFaxNumber}
          visits={visits}
          documents={documents}
          isSending={controller.isSending}
          onSubmit={controller.send}
          formId={formId}
        />
      )}
    </AppDialog>
  );
};
