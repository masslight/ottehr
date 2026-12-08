// Mock patient document folders for the Upload / Scan document stories (not a story itself).
import { createPatientDocumentLists } from 'utils/lib/fhir/list';
import type { FetchMock } from '../../harness/story';

export const PATIENT_ID = 'pat-1';

const folderLists = createPatientDocumentLists(`Patient/${PATIENT_ID}`).map((list, i) => ({
  ...list,
  id: `list-${i + 1}`,
}));

/** The "Insurance Cards" folder, as if the user had it open in Patient → Documents. */
export const INSURANCE_FOLDER_ID = folderLists.find((l) => l.code?.coding?.[0]?.display === 'Insurance Cards')?.id;

const bundle = (resources: unknown[]): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource })),
});

export const documentFolderMocks: FetchMock[] = [
  {
    // Per-patient folder Lists (code=patient-docs-folder); the custom-folders catalog search gets none.
    url: /\/fhir\/List\b/,
    response: ({ url, body }: { url: string; body: unknown }) =>
      `${url} ${typeof body === 'string' ? body : JSON.stringify(body ?? '')}`.includes('patient-docs-folder')
        ? bundle(folderLists)
        : bundle([]),
  },
];
