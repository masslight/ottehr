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
    try {
      await Promise.all(ids.map((id) => tagRecord(id, action, value)));
      void refetch();
      enqueueSnackbar(`Tag ${value} ${action === 'add' ? 'added to' : 'removed from'} selected ${recordLabel}.`, {
        variant: 'success',
      });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : JSON.stringify(err));
    } finally {
      setSubmitting(false);
    }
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
        />
      </Box>
    </ConfirmDialog>
  );
}
