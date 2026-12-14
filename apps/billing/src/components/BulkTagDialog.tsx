import { Box } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { TagSelect } from './TagSelect';

export type BulkTagAction = 'add' | 'remove';

interface BulkTagDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  action: BulkTagAction;
  ids: string[];
  // Tags on the selected records. Removal offers them alongside the defined tags, so a tag whose
  // definition was renamed or deleted can still be taken off; adding stays limited to defined tags.
  appliedTags?: string[];
  recordLabel: string;
  tagRecord: (id: string, action: BulkTagAction, tagName: string) => Promise<unknown>;
  refetch: () => Promise<void>;
  includeSystemTags?: boolean;
}

export function BulkTagDialog({
  open,
  setOpen,
  action,
  ids,
  appliedTags,
  recordLabel,
  tagRecord,
  refetch,
  includeSystemTags,
}: BulkTagDialogProps): ReactElement {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  // The records this run of the dialog works on, taken when it opens: the list's refresh can clear
  // the grid selection (the claims list does), and a retry after a partial failure narrows them to
  // the ones that failed.
  const [targets, setTargets] = useState(() => ({ ids, appliedTags: appliedTags ?? [] }));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTargets({ ids, appliedTags: appliedTags ?? [] });
      setValue('');
      setError(undefined);
    }
  }
  const targetIds = targets.ids;

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (targetIds.length === 0 || !value) return;
    setSubmitting(true);
    setError(undefined);
    // Wait for every update: one failing doesn't stop the others from committing. The list is then
    // refreshed either way, and the dialog stays busy until that refresh lands too, so a quick retry
    // can't start a second search whose older response overwrites the retried tags.
    const results = await Promise.allSettled(targetIds.map((id) => tagRecord(id, action, value)));
    try {
      await refetch();
    } catch (err) {
      // the list reports its own load errors; the tag updates' outcome is still worth showing
      console.error('Failed to refresh after tagging:', err);
    }
    setSubmitting(false);

    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failures.length === 0) {
      enqueueSnackbar(`Tag ${value} ${action === 'add' ? 'added to' : 'removed from'} selected ${recordLabel}.`, {
        variant: 'success',
      });
      setOpen(false);
      return;
    }
    // confirming again retries just the ones that failed
    const failedIds = targetIds.filter((_, index) => results[index].status === 'rejected');
    setTargets((current) => ({ ...current, ids: failedIds }));
    const reason = failures[0].reason;
    const reasonText = reason instanceof Error ? reason.message : JSON.stringify(reason);
    setError(`Failed to update ${failures.length} of ${targetIds.length} ${recordLabel}: ${reasonText}`);
  }, [targetIds, value, tagRecord, action, refetch, recordLabel, setOpen]);

  return (
    <ConfirmDialog
      open={open}
      title={action === 'add' ? `Add tag to ${recordLabel}` : `Remove tag from ${recordLabel}`}
      confirmLabel={action === 'add' ? 'Add tag' : 'Remove tag'}
      loading={submitting}
      onConfirm={() => void handleSubmit()}
      onCancel={() => setOpen(false)}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
        Pick a tag to {action === 'add' ? 'add to' : 'remove from'} {targetIds.length} selected {recordLabel}.
        <TagSelect
          value={value}
          onChange={setValue}
          label="Tag"
          required
          error={!!error}
          helperText={error}
          includeSystemTags={includeSystemTags}
          extraTagNames={action === 'remove' ? targets.appliedTags : undefined}
        />
      </Box>
    </ConfirmDialog>
  );
}
