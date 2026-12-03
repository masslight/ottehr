import { Operation } from 'fast-json-patch';
import { Annotation, MedicationStatement, Provenance } from 'fhir/r4b';
import { FHIR_EXTENSION, MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING } from 'utils/lib/fhir/constants';
import { isPrescriptionStaffNote } from '../../shared/chart-data';

export interface StatementAuthor {
  practitionerId?: string;
  /** "Last, First", shown under the Taking chip */
  name?: string;
}

/** The staff note as stored: one Annotation marked by its extension, with who wrote it and when. */
export const makeStaffNote = (text: string, author: StatementAuthor, time: string): Annotation => ({
  text,
  time,
  ...(author.practitionerId
    ? { authorReference: { reference: `Practitioner/${author.practitionerId}`, display: author.name } }
    : author.name
    ? { authorString: author.name }
    : {}),
  extension: [{ url: FHIR_EXTENSION.MedicationStatement.staffNote.url, valueBoolean: true }],
});

/** The patch that puts `note` in place of the statement's staff note (an empty one removes it), leaving every other
 * note, such as an intake marker, as it is. */
export const staffNotePatch = (statement: MedicationStatement, note: Annotation | undefined): Operation[] => {
  const notes = statement.note ?? [];
  const index = notes.findIndex(isPrescriptionStaffNote);
  if (!note) {
    if (index < 0) return [];
    return notes.length === 1 ? [{ op: 'remove', path: '/note' }] : [{ op: 'remove', path: `/note/${index}` }];
  }
  if (index >= 0) return [{ op: 'replace', path: `/note/${index}`, value: note }];
  return notes.length ? [{ op: 'add', path: '/note/-', value: note }] : [{ op: 'add', path: '/note', value: [note] }];
};

/** The notes as the patch leaves them, to answer without reading the statement back. */
export const staffNoteApplied = (statement: MedicationStatement, note: Annotation | undefined): Annotation[] => {
  const others = (statement.note ?? []).filter((candidate) => !isPrescriptionStaffNote(candidate));
  return note ? [...others, note] : others;
};

/** Who marked the statement active or inactive, and when. */
export const makeStatusProvenance = (statementId: string, author: StatementAuthor, recorded: string): Provenance => ({
  resourceType: 'Provenance',
  activity: { coding: [MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING] },
  target: [{ reference: `MedicationStatement/${statementId}` }],
  recorded,
  agent: [
    {
      who: author.practitionerId
        ? { reference: `Practitioner/${author.practitionerId}`, display: author.name }
        : { display: author.name },
    },
  ],
});
