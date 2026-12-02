import { Box, Chip, Typography } from '@mui/material';
import { ReactElement, useCallback, useState } from 'react';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { BillingTag } from 'utils/lib/types/data/billing/billing.types';
import { searchBillingTags } from '../api/api';
import { useApiClients } from '../hooks/useAppClients';

interface TagAdderProps {
  existingTags: string[];
  // Applies the tag; a rejection is shown next to the picker.
  onAdd: (tagName: string) => Promise<void>;
  // System-managed tags describe claims, so a record of another kind leaves them out.
  includeSystemTags?: boolean;
}

// The "+ Tag" chip on a record's detail page: opens the defined tags, not yet applied, as chips to
// click.
export function TagAdder({ existingTags, onAdd, includeSystemTags = true }: TagAdderProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [open, setOpen] = useState(false);
  const [allTags, setAllTags] = useState<BillingTag[]>([]);
  const [addError, setAddError] = useState<string | null>(null);

  const loadTags = useCallback(async (): Promise<void> => {
    if (!oystehrZambda) return;
    setAddError(null);
    try {
      const res = await searchBillingTags(oystehrZambda);
      setAllTags(res.tags ?? []);
    } catch (err) {
      setAllTags([]);
      setAddError(getApiError({ error: err, defaultError: 'Failed to load tags' }));
    }
  }, [oystehrZambda]);

  const handleAdd = useCallback(
    async (tagName: string): Promise<void> => {
      setAddError(null);
      try {
        await onAdd(tagName);
      } catch (err) {
        setAddError(getApiError({ error: err, defaultError: 'Failed to add tag' }));
        return;
      }
      setOpen(false);
    },
    [onAdd]
  );

  const available = allTags.filter((t) => !existingTags.includes(t.name) && (includeSystemTags || !t.isSystemTag));

  return (
    <>
      <Chip
        label="+ Tag"
        size="small"
        variant="outlined"
        onClick={() => {
          setOpen(!open);
          if (!open) void loadTags();
        }}
        sx={{ borderRadius: '4px', cursor: 'pointer', borderStyle: 'dashed' }}
      />
      {open && (available.length > 0 || addError) && (
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {available.map((t) => (
            <Chip
              key={t.id || t.name}
              label={t.name}
              size="small"
              color="primary"
              variant="outlined"
              onClick={() => void handleAdd(t.name)}
              sx={{ borderRadius: '4px', cursor: 'pointer' }}
            />
          ))}
          {addError && (
            <Typography variant="caption" color="error">
              {addError}
            </Typography>
          )}
        </Box>
      )}
    </>
  );
}
