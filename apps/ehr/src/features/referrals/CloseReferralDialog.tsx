import { MenuItem, Stack, TextField } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { FC, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  REFERRAL_CLOSE_REASON_LABELS,
  REFERRAL_CLOSE_REASONS,
  ReferralCloseReason,
} from 'utils/lib/types/api/referrals/referrals.types';
import { useUpdateReferralStatusMutation } from './referrals.queries';

interface CloseReferralDialogProps {
  referralId: string;
  onClose: () => void;
}

export const CloseReferralDialog: FC<CloseReferralDialogProps> = ({ referralId, onClose }) => {
  const [reason, setReason] = useState<ReferralCloseReason | ''>('');
  const [outcome, setOutcome] = useState('');
  // The missing reason shows only once Close Referral has been tried.
  const [attempted, setAttempted] = useState(false);
  const { mutateAsync, isPending } = useUpdateReferralStatusMutation();
  const reasonError = attempted && !reason ? 'Select a reason' : undefined;

  const confirm = async (): Promise<void> => {
    setAttempted(true);
    if (!reason) return;
    try {
      await mutateAsync({ action: 'close', referralId, reason, outcome: outcome.trim() || undefined });
      onClose();
    } catch (error) {
      console.error(error);
      enqueueSnackbar('Failed to close the referral. Please try again.', { variant: 'error' });
    }
  };

  return (
    <AppDialog
      variant="destructive"
      open
      onClose={onClose}
      title="Close referral"
      data-testid={dataTestIds.referrals.closeDialog}
      primary={{ label: 'Close Referral', onClick: confirm, loading: isPending }}
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField
          select
          size="small"
          label="Reason"
          required
          value={reason}
          onChange={(event) => setReason(event.target.value as ReferralCloseReason)}
          error={Boolean(reasonError)}
          helperText={reasonError}
          data-testid={dataTestIds.referrals.closeReason}
        >
          {REFERRAL_CLOSE_REASONS.map((option) => (
            <MenuItem key={option} value={option}>
              {REFERRAL_CLOSE_REASON_LABELS[option]}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label="Outcome (optional)"
          value={outcome}
          onChange={(event) => setOutcome(event.target.value)}
          inputProps={{ maxLength: 500, 'data-testid': dataTestIds.referrals.closeOutcome }}
        />
      </Stack>
    </AppDialog>
  );
};
