import { Box } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useEffect, useState } from 'react';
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
  useEffect(() => {
    setValue('');
    setError(undefined);
  }, [open]);

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (ids.length === 0 || !value) return;
    setSubmitting(true);
    setError(undefined);
    // Wait for every update: one failing doesn't stop the others from committing, so the dialog
    // stays busy until all have settled and the list is refreshed either way.
    const results = await Promise.allSettled(ids.map((id) => tagRecord(id, action, value)));
    void refetch();
    setSubmitting(false);

    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failures.length === 0) {
      enqueueSnackbar(`Tag ${value} ${action === 'add' ? 'added to' : 'removed from'} selected ${recordLabel}.`, {
        variant: 'success',
      });
      setOpen(false);
      return;
    }
    // Adding or removing a tag is idempotent, so confirming again retries just the failed ones.
    const reason = failures[0].reason;
    const reasonText = reason instanceof Error ? reason.message : JSON.stringify(reason);
    setError(`Failed to update ${failures.length} of ${ids.length} ${recordLabel}: ${reasonText}`);
  }, [ids, value, tagRecord, action, refetch, recordLabel, setOpen]);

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
        Pick a tag to {action === 'add' ? 'add to' : 'remove from'} {ids.length} selected {recordLabel}.
        <TagSelect
          value={value}
          onChange={setValue}
          label="Tag"
          required
          error={!!error}
          helperText={error}
          includeSystemTags={includeSystemTags}
          extraTagNames={action === 'remove' ? appliedTags : undefined}
        />
      </Box>
    </ConfirmDialog>
  );
}
