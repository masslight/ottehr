import { Autocomplete, TextField } from '@mui/material';
import { FC, useEffect, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { DmeQuickPickData } from 'utils/lib/types/api/quick-picks.types';

interface DmeQuickPickDialogsProps {
  open: boolean;
  name: string;
  onNameChange: (name: string) => void;
  existingQuickPicks: DmeQuickPickData[];
  saving: boolean;
  onClose: () => void;
  onSave: (overwriteId?: string) => void;
}

export const DmeQuickPickDialogs: FC<DmeQuickPickDialogsProps> = ({
  open,
  name,
  onNameChange,
  existingQuickPicks,
  saving,
  onClose,
  onSave,
}) => {
  const [overwriteTarget, setOverwriteTarget] = useState<DmeQuickPickData | null>(null);
  // The name error shows only once Save has been tried, and is forgotten when the dialog closes.
  const [saveAttempted, setSaveAttempted] = useState(false);
  useEffect(() => {
    if (!open) setSaveAttempted(false);
  }, [open]);
  const nameError = saveAttempted && !name.trim() ? 'Quick pick name is required' : undefined;

  return (
    <>
      <AppDialog
        variant="form"
        size="s"
        open={open}
        onClose={onClose}
        title="Add to quick picks"
        primary={{
          label: 'Save Quick Pick',
          loading: saving,
          onClick: () => {
            setSaveAttempted(true);
            if (!name.trim()) return;
            const existing = existingQuickPicks.find(
              (quickPick) => quickPick.name.toLowerCase() === name.trim().toLowerCase()
            );
            if (existing?.id) {
              setOverwriteTarget(existing);
            } else {
              onSave();
            }
          },
        }}
      >
        <Autocomplete
          freeSolo
          options={existingQuickPicks.map((quickPick) => quickPick.name)}
          value={name}
          onChange={(_e, newValue) => onNameChange(newValue ?? '')}
          onInputChange={(_e, newInputValue) => onNameChange(newInputValue)}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Quick Pick Name"
              fullWidth
              sx={{ mt: 1 }}
              autoFocus
              error={Boolean(nameError)}
              helperText={nameError}
              placeholder="Enter a name or select an existing quick pick"
            />
          )}
        />
      </AppDialog>

      <AppDialog
        variant="confirm"
        open={overwriteTarget != null}
        onClose={() => setOverwriteTarget(null)}
        title="Update existing quick pick?"
        primary={{
          label: 'Replace',
          onClick: () => {
            const targetId = overwriteTarget?.id;
            setOverwriteTarget(null);
            if (targetId) onSave(targetId);
          },
        }}
      >
        A quick pick named &ldquo;{overwriteTarget?.name}&rdquo; already exists. Do you want to replace it with the
        current DME order data?
      </AppDialog>
    </>
  );
};
