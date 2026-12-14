import { VitalFieldNames } from '../../types/api/chart-data/chart-data.constants';
import { NOTE_TYPE, NoteDTO } from '../../types/api/chart-data/chart-data.types';
import { createVitalsSearchConfig } from './create-vitals-search-config.helper';

/** The note types the in-person visit note shows. */
export const progressNoteNoteTypes: NOTE_TYPE[] = [
  NOTE_TYPE.SCREENING,
  NOTE_TYPE.VITALS,
  NOTE_TYPE.INTAKE,
  NOTE_TYPE.ALLERGY,
  NOTE_TYPE.INTAKE_MEDICATION,
  NOTE_TYPE.HOSPITALIZATION,
  NOTE_TYPE.MEDICAL_CONDITION,
  NOTE_TYPE.SURGICAL_HISTORY,
  NOTE_TYPE.MEDICATION,
  NOTE_TYPE.ADDENDUM,
];

/** The note types the telemed visit note shows. */
export const telemedProgressNoteNoteTypes: NOTE_TYPE[] = [NOTE_TYPE.VITALS, NOTE_TYPE.ADDENDUM];

/**
 * The notes written in this visit's encounter. The history-style note types (allergy, medication,
 * hospitalization, ...) are read across all of the patient's encounters so the screens that edit them can list
 * earlier visits' notes under "See more"; the visit note itself (on screen, in its PDF and in the discharge
 * summary) shows only this visit's.
 */
export const thisVisitNotes = (notes: NoteDTO[], encounterId: string | undefined): NoteDTO[] =>
  notes.filter((note) => note.encounterId === encounterId);

/** The search the visit note reads the encounter's vitals with: every vital field's tag, newest first. */
export const vitalsObservationsRequest: { _sort: string; _count: number; _tag: string } = {
  _sort: '-_lastUpdated',
  _count: 100,
  _tag: Object.values(VitalFieldNames)
    .map((name) => (createVitalsSearchConfig(name, 'encounter').searchParams as { _tag: string })._tag)
    .join(','),
};
