import { enqueueSnackbar } from 'notistack';
import { FC, useRef, useState } from 'react';
import { revokeActionLog } from 'src/api/api';
import { ActionLogEntry } from 'utils/lib/types/api/action-logs.types';
import { AppDialog } from '../../components/dialogs/AppDialog';
import { RoundedButton } from '../../components/RoundedButton';
import { useApiClients } from '../../hooks/useAppClients';

interface RevokeActionButtonProps {
  log: ActionLogEntry;
  onRevoked: () => void;
}

/** Kills an emailed document link, for a send that went to the wrong address or should no longer be open. */
export const RevokeActionButton: FC<RevokeActionButtonProps> = ({ log, onRevoked }) => {
  const { oystehrZambda } = useApiClients();
  const [open, setOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const isPendingRef = useRef(false);

  const handleRevoke = async (): Promise<void> => {
    if (!oystehrZambda || isPendingRef.current) return;
    isPendingRef.current = true;
    setIsPending(true);
    try {
      await revokeActionLog(oystehrZambda, { attemptId: log.attemptId });
      enqueueSnackbar('Link revoked.', { variant: 'success' });
      onRevoked();
    } catch (error) {
      console.error('Failed to revoke document link', error);
      enqueueSnackbar('Could not revoke this link. Please try again.', { variant: 'error' });
    } finally {
      isPendingRef.current = false;
      setIsPending(false);
    }
  };

  return (
    <>
      <RoundedButton
        variant="outlined"
        color="error"
        onClick={() => setOpen(true)}
        disabled={isPending}
        loading={isPending}
      >
        Revoke
      </RoundedButton>
      <AppDialog
        variant="destructive"
        open={open}
        onClose={() => setOpen(false)}
        title="Revoke link?"
        primary={{
          label: 'Revoke Link',
          // handleRevoke reports its own errors and never rejects, so the dialog closes either way.
          onClick: async () => {
            await handleRevoke();
            setOpen(false);
          },
          loading: isPending,
        }}
      >
        {`The link emailed to ${log.recipientAddress} will stop opening, and an expired link will no longer re-send.`}
      </AppDialog>
    </>
  );
};
