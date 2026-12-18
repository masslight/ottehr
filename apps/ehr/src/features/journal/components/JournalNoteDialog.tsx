import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { saveFreeFormEncounter } from 'src/api/api';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import { useOystehrAPIClient } from 'src/features/visits/shared/hooks/useOystehrAPIClient';
import { useApiClients } from 'src/hooks/useAppClients';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { NOTE_TYPE, NoteDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { JournalPatient, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { formatVisitLabel, JOURNAL_COLORS } from '../helpers/journalHelpers';

export type JournalNoteTarget =
  | { mode: 'free-form'; patient: JournalPatient }
  | { mode: 'addendum'; patient: JournalPatient; visit: JournalVisit };

interface Props {
  target: JournalNoteTarget;
  onClose: () => void;
  onSaved: () => void;
}

/** Free form note: saved to the chart, not linked to a visit. Addendum: added to the visit's progress note. */
export const JournalNoteDialog = ({ target, onClose, onSaved }: Props): ReactElement => {
  const { oystehrZambda } = useApiClients();
  const apiClient = useOystehrAPIClient();
  const user = useEvolveUser();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const isAddendum = target.mode === 'addendum';
  const title = isAddendum ? 'Addendum' : 'Free Form Note';
  const visitLabel = isAddendum ? formatVisitLabel(target.visit.start) : '';
  const where = isAddendum ? `${target.patient.name} · Progress Note for ${visitLabel}` : target.patient.name;
  const stamp = `${DateTime.now().toFormat('MMM d, yyyy h:mm a')} · ${user?.userName ?? ''}`;
  const textError = submitAttempted && !text.trim() ? 'This field is required' : undefined;

  const save = async (): Promise<void> => {
    setSubmitAttempted(true);
    if (!text.trim()) return;
    if (!oystehrZambda || !user) return;
    setSaving(true);
    try {
      if (target.mode === 'addendum') {
        const note: NoteDTO = {
          type: NOTE_TYPE.ADDENDUM,
          text: text.trim(),
          authorId: user.profile?.split('/')?.[1] ?? 'unknown',
          authorName: user.userName,
          patientId: target.patient.patientId,
          encounterId: target.visit.encounterId,
        };
        await apiClient?.saveChartData?.({ encounterId: target.visit.encounterId, notes: [note] });
        enqueueSnackbar('Addendum saved', { variant: 'success' });
      } else {
        await saveFreeFormEncounter(oystehrZambda, { patientId: target.patient.patientId, note: text.trim() });
        enqueueSnackbar('Note saved', { variant: 'success' });
      }
      onSaved();
      onClose();
    } catch (error) {
      console.error(error);
      enqueueSnackbar(
        target.mode === 'addendum'
          ? 'Error during addendum saving. Please try again.'
          : "Couldn't save the note. Please try again.",
        { variant: 'error' }
      );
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
          placeholder={target.mode === 'addendum' ? 'Enter addendum...' : 'Enter free form note here...'}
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
