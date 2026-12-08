import { Autocomplete, TextField } from '@mui/material';
import { ReactElement, useEffect, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';

interface QuickPickSaveDialogsProps<T extends { id?: string; name: string }> {
  open: boolean;
  name: string;
  onNameChange: (name: string) => void;
  existingQuickPicks: T[];
  saving: boolean;
  onClose: () => void;
  onSave: (overwriteId?: string) => void;
  /** Used in the replace confirmation, e.g. "procedure" or "radiology order". */
  entityLabel: string;
}

export const QuickPickSaveDialogs = <T extends { id?: string; name: string }>({
  open,
  name,
  onNameChange,
  existingQuickPicks,
  saving,
  onClose,
  onSave,
  entityLabel,
}: QuickPickSaveDialogsProps<T>): ReactElement => {
  const [overwriteTarget, setOverwriteTarget] = useState<T | null>(null);
  // The pick chosen from the dropdown, so Replace targets it by id even when two picks share a name.
  const [selected, setSelected] = useState<T | null>(null);
  // Set by a Save click with no name; cleared whenever the dialog opens or closes.
  const [showNameError, setShowNameError] = useState(false);
  const nameError = showNameError && !name.trim();

  useEffect(() => {
    if (open) setSelected(null);
    setShowNameError(false);
  }, [open]);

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
            const typed = name.trim().toLowerCase();
            if (!typed) {
              setShowNameError(true);
              return;
            }
            const existing =
              selected?.name.toLowerCase() === typed
                ? selected
                : existingQuickPicks.find((quickPick) => quickPick.name.toLowerCase() === typed);
            if (existing?.id) {
              // Replacing keeps the existing pick's name, not the case/whitespace variant typed.
              onNameChange(existing.name);
              setOverwriteTarget(existing);
            } else {
              onSave();
            }
          },
        }}
      >
        <Autocomplete<T, false, false, true>
          freeSolo
          options={existingQuickPicks}
          getOptionLabel={(option) => (typeof option === 'string' ? option : option.name)}
          getOptionKey={(option) => (typeof option === 'string' ? option : option.id ?? option.name)}
          value={selected ?? name}
          inputValue={name}
          onChange={(_e, newValue) => {
            if (typeof newValue === 'string' || newValue == null) {
              setSelected(null);
              onNameChange(newValue ?? '');
            } else {
              setSelected(newValue);
              onNameChange(newValue.name);
            }
          }}
          onInputChange={(_e, newInputValue, reason) => {
            // only what the user types or clears; picking an option and blurring report other reasons
            if (reason !== 'input' && reason !== 'clear') return;
            setSelected(null);
            onNameChange(newInputValue);
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Quick Pick Name"
              fullWidth
              sx={{ mt: 1 }}
              autoFocus
              placeholder="Enter a name or select an existing quick pick"
              error={nameError}
              helperText={nameError ? 'Quick pick name is required' : undefined}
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
        current {entityLabel} data?
      </AppDialog>
    </>
  );
};
