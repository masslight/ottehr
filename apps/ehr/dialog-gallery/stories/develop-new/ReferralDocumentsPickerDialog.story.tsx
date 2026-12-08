import { DocumentReference, List } from 'fhir/r4b';
import { ReferralDocumentsPickerDialog } from 'src/features/referrals/ReferralDocumentsPickerDialog';
import { BUCKET_NAMES, FOLDERS_CONFIG } from 'utils/lib/fhir/constants';
import { PATIENT_FOLDERS_CODE } from 'utils/lib/fhir/list';
import { defineStory } from '../../harness/story';
import { encounterId, patientId, referral } from './_referrals';

// The current visit (left out of the picker) and two earlier ones.
const visits = [
  { encounterId, appointmentId: '7c3b1c0e-52f6-4a0b-9d5e-2f4b8a6d9e10', dateTime: '2026-11-01T15:00:00.000Z' },
  {
    encounterId: '2e4c6a8b-0d1f-4b3d-8f5a-7c9e1b3d5f72',
    appointmentId: '1a9d4f27-3c1b-4e75-8a40-6b2f0c9e5d21',
    dateTime: '2026-09-22T15:00:00.000Z',
  },
  {
    encounterId: '9f7d5b3a-1c0e-4a2c-b6d8-4e2a0c8e6b93',
    appointmentId: '9e2b7a63-0f4d-4c18-b7d2-3a5e8f1c6b32',
    dateTime: '2026-03-19T14:30:00.000Z',
  },
];

const docRef = (id: string, title: string, date: string, visitEncounterId: string): DocumentReference => ({
  resourceType: 'DocumentReference',
  id,
  status: 'current',
  date,
  subject: { reference: `Patient/${patientId}` },
  context: { encounter: [{ reference: `Encounter/${visitEncounterId}` }] },
  content: [{ attachment: { title, url: `https://mock.invalid/z3/docs/${id}.pdf`, contentType: 'application/pdf' } }],
});

const documents: DocumentReference[] = [
  docRef(
    'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51',
    'Visit note 11-01-2026',
    '2026-11-01T16:10:00.000Z',
    visits[0].encounterId
  ),
  docRef(referral.earlierDocuments[0].id, 'XR wrist 3 views', '2026-09-23T15:00:00.000Z', visits[1].encounterId),
  docRef(
    'd2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f62',
    'Visit note 09-22-2026',
    '2026-09-22T16:05:00.000Z',
    visits[1].encounterId
  ),
  docRef(
    'e3f4a5b6-c7d8-4e9f-0a1b-2c3d4e5f6a73',
    'Discharge summary 09-22-2026',
    '2026-09-22T16:20:00.000Z',
    visits[1].encounterId
  ),
  docRef(
    'f4a5b6c7-d8e9-4f0a-1b2c-3d4e5f6a7b84',
    'Visit note 03-19-2026',
    '2026-03-19T15:10:00.000Z',
    visits[2].encounterId
  ),
];

const folderList = (internalName: string, ids: string[]): List => ({
  resourceType: 'List',
  id: `0a0b0c0d-0e0f-4a1b-8c2d-${internalName.length.toString().padStart(12, '0')}`,
  status: 'current',
  mode: 'working',
  title: internalName,
  subject: { reference: `Patient/${patientId}` },
  code: {
    coding: [
      {
        code: PATIENT_FOLDERS_CODE,
        display: FOLDERS_CONFIG.find((folder) => folder.title === internalName)?.display ?? internalName,
      },
    ],
  },
  entry: ids.map((id) => ({ item: { reference: `DocumentReference/${id}` } })),
});

const lists: List[] = [
  folderList(BUCKET_NAMES.VISIT_NOTES, [documents[0].id!, documents[2].id!, documents[3].id!, documents[4].id!]),
  folderList(BUCKET_NAMES.RADIOLOGY_REPORTS, [documents[1].id!]),
];

const bundle = (resources: unknown[]): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource })),
});

export default defineStory({
  title: 'Add documents to a referral (pick from earlier visits)',
  source: 'apps/ehr/src/features/referrals/ReferralDocumentsPickerDialog.tsx',
  base: 'AppDialog',
  kind: 'picker',
  where: 'Visit → Plan → Referrals card → referral form → "+ Add from earlier visits"',
  mocks: [
    { url: 'get-patient-visit-history', response: { status: 200, output: { visits } } },
    {
      url: /\/fhir\/List/,
      response: ({ url, body }: { url: string; body: unknown }) =>
        bundle(`${url} ${JSON.stringify(body ?? '')}`.includes('catalog') ? [] : lists),
    },
    {
      url: /\/fhir\/DocumentReference/,
      response: ({ url, body }: { url: string; body: unknown }) => {
        const query = decodeURIComponent(`${url} ${JSON.stringify(body ?? '')}`);
        const folder = lists.find((list) => query.includes(list.id!));
        const ids = folder?.entry?.map((entry) => entry.item.reference!.split('/')[1]);
        return bundle(ids ? documents.filter((document) => ids.includes(document.id!)) : documents);
      },
    },
  ],
  render: () => (
    <ReferralDocumentsPickerDialog
      patientId={patientId}
      encounterId={encounterId}
      selected={referral.earlierDocuments}
      onClose={() => undefined}
      onAdd={() => undefined}
    />
  ),
  play: async ({ screen }) => {
    await screen.findByTestId('referral-documents-picker');
    await screen.findByText(/Discharge summary 09-22-2026/, undefined, { timeout: 10000 });
  },
  notes:
    "Mounted directly for a visit's referral that already holds one earlier document (ticked). Patient folders, documents and visit history are mocked at the FHIR / zambda level; the current visit's own note is left out by the picker.",
});
