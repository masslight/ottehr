import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { saveFreeFormEncounter } from 'src/api/api';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import { useApiClients } from 'src/hooks/useAppClients';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { JournalPatient } from 'utils/lib/types/api/provider-journal.types';
import { JOURNAL_COLORS } from '../helpers/journalHelpers';

export type JournalNoteTarget = { mode: 'free-form'; patient: JournalPatient };

interface Props {
  target: JournalNoteTarget;
  onClose: () => void;
  onSaved: () => void;
}

/** Free form note: saved to the chart, not linked to a visit. */
export const JournalNoteDialog = ({ target, onClose, onSaved }: Props): ReactElement => {
  const { oystehrZambda } = useApiClients();
  const user = useEvolveUser();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const title = 'Free Form Note';
  const where = target.patient.name;
  const stamp = `${DateTime.now().toFormat('MMM d, yyyy h:mm a')} · ${user?.userName ?? ''}`;
  const textError = submitAttempted && !text.trim() ? 'This field is required' : undefined;

  const save = async (): Promise<void> => {
    setSubmitAttempted(true);
    if (!text.trim()) return;
    if (!oystehrZambda || !user) return;
    setSaving(true);
    try {
      await saveFreeFormEncounter(oystehrZambda, { patientId: target.patient.patientId, note: text.trim() });
      enqueueSnackbar('Note saved', { variant: 'success' });
      onSaved();
      onClose();
    } catch (error) {
      console.error(error);
      enqueueSnackbar("Couldn't save the note. Please try again.", { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontSize: 20, fontWeight: 600, color: 'primary.dark', pb: 1 }}>{title}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, color: JOURNAL_COLORS.text2, fontSize: 13 }}>
          {where}
          {target.patient.birthDate && <PatientDateOfBirth dateOfBirth={target.patient.birthDate} />}
        </Box>
        <Box sx={{ color: JOURNAL_COLORS.text2, fontSize: 13 }}>{stamp}</Box>
        <TextField
          autoFocus
          multiline
          minRows={6}
          fullWidth
          value={text}
          onChange={(e) => setText(e.target.value)}
          required
          error={!!textError}
          helperText={textError}
          placeholder="Enter free form note here..."
          inputProps={{ 'aria-label': title }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={onClose} sx={{ borderRadius: '18px', textTransform: 'none' }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={saving}
          onClick={() => void save()}
          sx={{ borderRadius: '18px', textTransform: 'none', px: 2.75 }}
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
};
