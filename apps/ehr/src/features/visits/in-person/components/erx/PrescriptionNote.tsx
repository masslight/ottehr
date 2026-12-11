import { LoadingButton } from '@mui/lab';
import { Input, Tooltip } from '@mui/material';
import { FC, useEffect, useRef, useState } from 'react';
import { GenericToolTip } from 'src/components/GenericToolTip';
import { ERX_PRESCRIPTION_NOTE_MAX_LENGTH } from 'utils/lib/types/api/erx.types';

interface PrescriptionNoteProps {
  note: string | undefined;
  /** The prescription's name, for the field's label */
  name: string;
  /** Why the note can't be edited, when it can't */
  unavailable?: string;
  /** Saves the trimmed note; resolves false when it didn't save (the caller tells the user), so it stays open */
  onSave: (note: string) => Promise<boolean>;
}

/** The row's internal note, as the tracking board's (AppointmentNote): borderless and clamped to two lines, with the
 * whole text on hover when it overflows, until clicked; then underlined with a Save button. */
export const PrescriptionNote: FC<PrescriptionNoteProps> = ({ note, name, unavailable, onSave }) => {
  const [draft, setDraft] = useState(note ?? '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // A note saved elsewhere, or read again, shows while this one isn't being edited.
  useEffect(() => {
    if (!editing) setDraft(note ?? '');
  }, [note, editing]);

  useEffect(() => {
    if (inputRef.current && !editing) {
      setOverflowing(inputRef.current.scrollHeight > inputRef.current.clientHeight);
    }
  }, [draft, editing]);

  const save = async (): Promise<void> => {
    setSaving(true);
    const saved = await onSave(draft.trim());
    setSaving(false);
    if (saved) setEditing(false);
  };

  const input = (
    <>
      <Input
        inputRef={inputRef}
        placeholder="Add internal note..."
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        multiline
        disabled={!!unavailable}
        disableUnderline={!editing}
        inputProps={{
          maxLength: ERX_PRESCRIPTION_NOTE_MAX_LENGTH,
          'aria-label': `Note for ${name}`,
          style: editing
            ? {}
            : {
                display: '-webkit-box',
                overflow: 'hidden',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: 2,
                // Up to 2 lines of text, and no taller than its lines, so it centres in a tall row
                maxHeight: '3em',
              },
        }}
        onClick={() => !unavailable && setEditing(true)}
        fullWidth
      />
      {editing && (
        <LoadingButton loading={saving} sx={{ marginTop: '8px', padding: '5px' }} onClick={save}>
          Save
        </LoadingButton>
      )}
    </>
  );

  if (unavailable) {
    return (
      <Tooltip title={unavailable}>
        <span style={{ display: 'inline-block', width: '100%' }}>{input}</span>
      </Tooltip>
    );
  }
  return overflowing && !editing ? (
    <GenericToolTip title={draft}>
      <span style={{ display: 'inline-block', width: '100%' }}>{input}</span>
    </GenericToolTip>
  ) : (
    input
  );
};
