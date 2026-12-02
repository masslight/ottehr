import { Box, Typography } from '@mui/material';
import { ReactElement, useEffect, useState } from 'react';
import { AppDialog } from './AppDialog';

interface EditPatientInfoDialogProps {
  title: string;
  modalOpen: boolean;
  onClose: () => void;
  input: ReactElement;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  submitButtonName: string;
  loading: boolean;
  /**
   * The input is incomplete in a way the browser's own `required` check does not see. The button
   * stays enabled; submitting shows `submitDisabledMessage` instead of calling `onSubmit`.
   */
  submitDisabled?: boolean;
  submitDisabledMessage?: string;
  error?: boolean;
  errorMessage?: string;
  modalDetails?: ReactElement;
}

export default function EditPatientInfoDialog({
  title,
  modalOpen,
  onClose,
  input,
  onSubmit,
  submitButtonName,
  loading,
  submitDisabled = false,
  submitDisabledMessage = 'Fill in all required fields',
  error,
  errorMessage,
  modalDetails,
}: EditPatientInfoDialogProps): ReactElement {
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!modalOpen) setSubmitted(false);
  }, [modalOpen]);

  return (
    <AppDialog
      variant="form"
      size="s"
      open={modalOpen}
      onClose={onClose}
      title={title}
      onSubmit={(e) => {
        // The shell's form is `noValidate`; keep the browser's own check of the callers' required inputs.
        if (!e.currentTarget.reportValidity()) {
          e.preventDefault();
          return;
        }
        if (submitDisabled) {
          e.preventDefault();
          setSubmitted(true);
          return;
        }
        void onSubmit(e);
      }}
      primary={{ label: submitButtonName, loading }}
    >
      {modalDetails}
      <Box sx={{ mt: 1 }}>{input}</Box>
      {submitted && submitDisabled && (
        <Typography color="error" variant="body2" mt={1}>
          {submitDisabledMessage}
        </Typography>
      )}
      {error && (
        <Typography color="error" variant="body2" mt={2}>
          {errorMessage}
        </Typography>
      )}
    </AppDialog>
  );
}
