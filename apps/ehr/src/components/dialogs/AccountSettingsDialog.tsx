import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { Button, IconButton, Typography } from '@mui/material';
import { Box, Stack } from '@mui/system';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { useEffect, useState } from 'react';
import { FormProvider, useFieldArray, useForm } from 'react-hook-form';
import { getPatientLoginPhoneNumbers, updatePatientLoginPhoneNumbers } from 'src/api/api';
import { dataTestIds } from 'src/constants/data-test-ids';
import { PATIENT_CHAT_DATA_QUERY_KEY } from 'src/features/chat/chat.queries';
import { useApiClients } from 'src/hooks/useAppClients';
import { normalizePhoneNumber } from 'utils/lib/fhir/resourcePatch';
import { PhoneInput } from '../input/PhoneInput';
import { AppDialog } from './AppDialog';

interface Props {
  patientId: string;
  handleClose: () => void;
}

export const AccountSettingsDialog: React.FC<Props> = ({ patientId, handleClose }) => {
  const methods = useForm();
  const { fields, append, remove } = useFieldArray({
    control: methods.control,
    name: 'phones',
  });

  const formValue = methods.watch();
  const [submitted, setSubmitted] = useState(false);
  const noPhones = !formValue.phones || formValue.phones.length === 0;

  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();

  const handleConfirm = async (): Promise<void> => {
    setSubmitted(true);
    const valid = await methods.trigger();
    if (valid && !noPhones) {
      try {
        if (oystehrZambda) {
          await updatePatientLoginPhoneNumbers(oystehrZambda, {
            patientId,
            phoneNumbers: formValue.phones.map((phone: { value: string }) => normalizePhoneNumber(phone.value)),
          });
          void queryClient.invalidateQueries({ queryKey: [PATIENT_CHAT_DATA_QUERY_KEY, patientId] });
          enqueueSnackbar('Login phone numbers successfully updated', { variant: 'success' });
        }
      } catch {
        enqueueSnackbar('Error occurred', { variant: 'error' });
      }
      handleClose();
    }
  };

  useEffect(() => {
    async function fetchPhoneNumbers(): Promise<void> {
      if (oystehrZambda) {
        const response = await getPatientLoginPhoneNumbers(oystehrZambda, {
          patientId,
        });
        methods.reset({
          phones: response.phoneNumbers.map((phone) => {
            return {
              value: phone.replace('+1', ''),
            };
          }),
        });
      }
    }
    void fetchPhoneNumbers();
  }, [oystehrZambda, patientId, methods]);

  return (
    <AppDialog
      variant="form"
      size="s"
      open={true}
      onClose={handleClose}
      title="Account settings"
      titleTestId={dataTestIds.inPersonModal.confirmationDialogue}
      primary={{
        label: 'Save',
        onClick: handleConfirm,
        // Until the patient's numbers have loaded there is nothing to save.
        disabled: !formValue.phones,
      }}
    >
      <Box data-testid={dataTestIds.dialog.inPersonModalContent}>
        <Typography>Phone numbers that have access to this patient</Typography>
        <FormProvider {...methods}>
          <Stack minWidth="500px" spacing={1} paddingTop="8px">
            {fields.map((field, index) => {
              return (
                <Stack direction="row" spacing={2} key={field.id}>
                  <PhoneInput name={'phones.' + index + '.value'} label="Phone" required />
                  <IconButton onClick={() => remove(index)} size="small" color="error">
                    <DeleteIcon />
                  </IconButton>
                </Stack>
              );
            })}
            {submitted && noPhones && (
              <Typography color="error" variant="body2">
                Add at least one phone number
              </Typography>
            )}
            <Box>
              <Button
                variant="text"
                startIcon={<AddIcon fontSize="small" />}
                style={{ textTransform: 'none' }}
                onClick={() => append({ value: '' })}
              >
                Add Number
              </Button>
            </Box>
          </Stack>
        </FormProvider>
      </Box>
    </AppDialog>
  );
};
