import { FormControl, TextField, Typography } from '@mui/material';
import React, { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { useParams } from 'react-router-dom';
import { inviteParticipant } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { useApiClients } from 'src/hooks/useAppClients';

interface InviteParticipantProps {
  modalOpen: boolean;
  onClose: () => void;
}

interface FormInputs {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}

const isNotBlank = (value: string): boolean => value.trim().length > 0;

const InviteParticipant = ({ modalOpen, onClose }: InviteParticipantProps): ReactElement => {
  // Errors show after the first submit attempt, then update as the fields change.
  const { register, handleSubmit, formState, reset } = useForm<FormInputs>();
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<boolean>(false);
  const { oystehrZambda } = useApiClients();
  const { id: appointmentID } = useParams();

  React.useEffect(() => {
    if (!modalOpen) {
      reset();
      setError(false);
    }
  }, [modalOpen, reset]);

  const onSubmit = async (data: FormInputs): Promise<void> => {
    setIsLoading(true);
    setError(false);
    if (!oystehrZambda) throw new Error('Zambda client not found');
    try {
      const response = await inviteParticipant(oystehrZambda, {
        appointmentId: appointmentID || '',
        firstName: data.firstName,
        lastName: data.lastName,
        phoneNumber: data.phone,
        emailAddress: data.email,
      });
      console.log('Participant invited successfully', response);
      onClose();
    } catch (error) {
      setError(true);
      console.error('Failed to invite participant', error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AppDialog
      variant="form"
      size="s"
      open={modalOpen}
      onClose={onClose}
      title="Invite participant"
      onSubmit={handleSubmit(onSubmit)}
      primary={{ label: 'Send Invite', loading: isLoading }}
    >
      <FormControl fullWidth required sx={{ mt: 2 }}>
        <TextField
          {...register('firstName', {
            required: 'First name is required',
            validate: (value) => isNotBlank(value) || 'First name is required',
          })}
          id="first-name"
          label="First Name"
          variant="outlined"
          fullWidth
          error={!!formState.errors.firstName}
          helperText={formState.errors.firstName?.message}
          required
        />
      </FormControl>
      <FormControl fullWidth required sx={{ mt: 2 }}>
        <TextField
          {...register('lastName', {
            required: 'Last name is required',
            validate: (value) => isNotBlank(value) || 'Last name is required',
          })}
          id="last-name"
          label="Last Name"
          variant="outlined"
          fullWidth
          error={!!formState.errors.lastName}
          helperText={formState.errors.lastName?.message}
          required
        />
      </FormControl>
      <FormControl fullWidth required sx={{ mt: 2 }}>
        <TextField
          {...register('phone', {
            required: 'Phone is required',
            validate: (value) => isNotBlank(value) || 'Phone is required',
          })}
          id="phone"
          label="Phone"
          variant="outlined"
          fullWidth
          error={!!formState.errors.phone}
          helperText={formState.errors.phone?.message}
          required
        />
      </FormControl>
      <FormControl fullWidth required sx={{ mt: 2 }}>
        <TextField
          {...register('email', {
            required: 'Email is required',
            validate: (value) => isNotBlank(value) || 'Email is required',
          })}
          id="email"
          label="Email"
          variant="outlined"
          fullWidth
          error={!!formState.errors.email}
          helperText={formState.errors.email?.message}
          required
        />
      </FormControl>
      {error && (
        <Typography color="error" variant="body2" mt={2}>
          There was an error inviting this participant, please try again.
        </Typography>
      )}
    </AppDialog>
  );
};

export default InviteParticipant;
