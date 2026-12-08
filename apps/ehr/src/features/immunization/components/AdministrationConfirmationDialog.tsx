import { Box, Stack, Typography } from '@mui/material';
import React, { useEffect } from 'react';
import { useFormContext } from 'react-hook-form';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { SelectInput } from 'src/components/input/SelectInput';
import { TextInput } from 'src/components/input/TextInput';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  ReasonListCodes,
  reasonListValues,
} from 'src/features/visits/in-person/components/medication-administration/medicationTypes';
import { REQUIRED_FIELD_ERROR_MESSAGE } from 'utils/lib/validation/constants';
import { ADMINISTERED, AdministrationType } from '../common';

interface Props {
  administrationType: AdministrationType;
  patientName: string | undefined;
  medicationName: string | undefined;
  dose: string;
  unit: string | undefined;
  route: string | undefined;
  open: boolean;
  handleClose: () => void;
  handleConfirm: () => void | Promise<void>;
}

export const AdministrationConfirmationDialog: React.FC<Props> = ({
  administrationType,
  patientName,
  medicationName,
  dose,
  unit,
  route,
  open,
  handleClose,
  handleConfirm,
}) => {
  const methods = useFormContext();
  const reason = methods.watch('reason');
  const needsReason = administrationType !== ADMINISTERED;
  // The reason fields live in the caller's form: a reason error left by one attempt must not be
  // waiting in the dialog the next time it opens.
  useEffect(() => {
    if (!open) methods.clearErrors(['reason', 'otherReason']);
  }, [open, methods]);
  const title = 'Order ' + administrationType.label.toLowerCase();
  const primary = {
    label: 'Mark as ' + administrationType.label,
    // Waits for the caller's handler, then closes; a failed handler leaves the dialog open.
    onClick: async (): Promise<void> => {
      // A missing reason is shown on its field instead of disabling the button. It is checked here,
      // before the caller's handler, which would otherwise resolve without submitting and close the dialog.
      if (needsReason) {
        const reasonFields = reason === ReasonListCodes.OTHER ? ['reason', 'otherReason'] : ['reason'];
        if (!(await methods.trigger(reasonFields))) return;
      }
      try {
        await handleConfirm();
        handleClose();
      } catch {
        // The caller's handler reports its own failure.
      }
    },
  };
  const content = (
    <Box display="flex" flexDirection="column" gap={1}>
      <Typography data-testid={dataTestIds.administrationConfirmationDialog.patient}>
        <strong>Patient:</strong> {patientName}
      </Typography>
      <Typography data-testid={dataTestIds.administrationConfirmationDialog.vaccine}>
        <strong>Immunization:</strong> {medicationName} / {dose}
        {unit} / {route}
      </Typography>
      <Typography data-testid={dataTestIds.administrationConfirmationDialog.message}>
        Please confirm that you want to mark this immunization order as {<strong>{administrationType.label}</strong>}
        {administrationType.type !== 'administered' ? ' and select the reason.' : '.'}
      </Typography>
      {administrationType.type !== 'administered' ? (
        <Stack spacing={2} sx={{ mt: 2 }}>
          <SelectInput
            dataTestId={dataTestIds.administrationConfirmationDialog.reasonField}
            name="reason"
            label="Reason"
            options={Object.keys(reasonListValues)}
            getOptionLabel={(option) => reasonListValues[option as ReasonListCodes]}
            required
          />
          {reason === ReasonListCodes.OTHER && (
            <TextInput
              name="otherReason"
              label="Specify reason"
              required
              // A reason of only spaces is as good as none.
              validate={(value) => Boolean(value?.trim()) || REQUIRED_FIELD_ERROR_MESSAGE}
            />
          )}
        </Stack>
      ) : null}
    </Box>
  );

  // Marking as administered is a plain confirmation; the other two outcomes ask for a reason.
  return needsReason ? (
    <AppDialog
      variant="form"
      size="s"
      open={open}
      onClose={handleClose}
      title={title}
      titleTestId={dataTestIds.inPersonModal.confirmationDialogue}
      primary={primary}
    >
      {content}
    </AppDialog>
  ) : (
    <AppDialog
      variant="confirm"
      open={open}
      onClose={handleClose}
      title={title}
      titleTestId={dataTestIds.inPersonModal.confirmationDialogue}
      primary={primary}
    >
      {content}
    </AppDialog>
  );
};
