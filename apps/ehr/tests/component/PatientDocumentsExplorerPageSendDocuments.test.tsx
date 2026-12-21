import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PATIENT_ID = '11111111-1111-1111-1111-111111111111';
const DOCUMENT_ID = '22222222-2222-2222-2222-222222222222';
const OLDER_DOCUMENT_ID = '33333333-3333-3333-3333-333333333333';
const ARCHIVE_ID = '44444444-4444-4444-4444-444444444444';
const mockUseSendDocuments = vi.fn();
const mockOpen = vi.fn();
const mockSearchDocuments = vi.fn();
const mockEnqueueSnackbar = vi.fn();

const document = (id: string, docName: string, whenAddedDate: string): any => ({ id, docName, whenAddedDate });
let mockDocuments: any[] = [];

vi.mock('notistack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('notistack')>()),
  enqueueSnackbar: (...args: unknown[]) => mockEnqueueSnackbar(...args),
}));

// The fax slice owns sending; this page's job is to hand it the documents the user picked.
let mockOnQueued: (() => void) | undefined;
vi.mock('src/features/send-documents/hooks/useSendDocuments', () => ({
  useSendDocuments: (source: unknown, options?: { onQueued?: () => void }) => {
    mockUseSendDocuments(source);
    mockOnQueued = options?.onQueued;
    return { isOpen: false, open: mockOpen, close: vi.fn(), isSending: false };
  },
}));
vi.mock('src/features/send-documents/ui/SendDocumentsDialog', () => ({
  SendDocumentsDialog: ({
    title,
    documents,
  }: {
    title?: string;
    documents?: { id: string; excludedReason?: string; omittedFileNames?: string[] }[];
  }) => (
    <div
      data-testid="send-documents-dialog"
      data-title={title}
      data-documents={JSON.stringify(documents?.map((item) => [item.id, Boolean(item.excludedReason)]) ?? [])}
      data-omitted={JSON.stringify(documents?.map((item) => item.omittedFileNames ?? []) ?? [])}
    />
  ),
}));
vi.mock('../../src/hooks/useGetPatient', () => ({
  useGetPatient: () => ({
    loading: false,
    patient: { resourceType: 'Patient', id: PATIENT_ID, name: [{ given: ['Oliver'], family: 'Black' }] },
  }),
}));
vi.mock('../../src/hooks/useGetPatientDocs', () => ({
  useGetPatientDocs: () => ({
    documents: mockDocuments,
    isLoadingDocuments: false,
    documentsFolders: [],
    isLoadingFolders: false,
    searchDocuments: mockSearchDocuments,
    downloadDocument: vi.fn(),
    renameDocument: vi.fn(),
    documentActions: {
      deleteDocumentAction: vi.fn(),
      uploadDocumentAction: vi.fn(),
      isUploading: false,
    },
  }),
  useGetPatientDocsFolders: () => ({ data: undefined, isLoading: false, isError: false }),
  parsePatientDocsFolders: () => [],
  usePatientDocsActions: () => ({ uploadDocumentAction: vi.fn(), isUploading: false }),
}));
vi.mock('../../src/hooks/usePatientVisitOptions', () => ({
  usePatientVisitOptions: () => ({
    visitOptions: [],
    isLoading: false,
    visitsByEncounterId: new Map(),
    visitsByAppointmentId: new Map(),
  }),
}));
vi.mock('../../src/state/patient.store', () => ({ usePatientStore: { setState: vi.fn() } }));
vi.mock('src/features/visits/shared/components/patient/Header', () => ({ Header: () => <div /> }));
vi.mock('src/features/visits/shared/components/patient/docs/PatientDocumentFoldersColumn', () => ({
  PatientDocumentFoldersColumn: () => <div />,
  PatientDocumentFoldersColumnSkeleton: () => <div />,
}));
vi.mock('src/features/visits/shared/components/patient/docs/PatientDocumentsExplorerTable', () => ({
  DocumentTableActionType: {
    ActionDownload: 'ActionDownload',
    ActionSend: 'ActionSend',
    ActionRename: 'ActionRename',
    ActionDelete: 'ActionDelete',
  },
  isDocumentSendable: (document: { docName: string }) => !document.docName.endsWith('.zip'),
  unsendableAttachmentNames: (document: { docName: string }) =>
    document.docName.includes(' & ') ? [document.docName.split(' & ')[1]] : [],
  PatientDocumentsExplorerTable: ({ documentTableActions, selectedDocumentIds, onSelectedDocumentIdsChange }: any) => (
    <>
      <button
        onClick={() => documentTableActions.onDocumentSend(DOCUMENT_ID)}
        data-can-send={String(documentTableActions.isActionAllowed(DOCUMENT_ID, 'ActionSend'))}
        data-can-rename={String(documentTableActions.isActionAllowed(DOCUMENT_ID, 'ActionRename'))}
      >
        Fax document row
      </button>
      <button onClick={() => onSelectedDocumentIdsChange([DOCUMENT_ID, ARCHIVE_ID, OLDER_DOCUMENT_ID])}>
        Select three
      </button>
      <button onClick={() => onSelectedDocumentIdsChange([ARCHIVE_ID])}>Select archive</button>
      <span data-testid="selected-count">{selectedDocumentIds.length}</span>
    </>
  ),
}));
vi.mock('../../src/components/CustomBreadcrumbs', () => ({ default: () => <div /> }));
vi.mock('../../src/components/DateSearch', () => ({ default: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { PatientDocumentsExplorer } from '../../src/features/visits/shared/components/patient/docs/PatientDocumentsExplorer';
import PatientDocumentsExplorerPage from '../../src/pages/PatientDocumentsExplorerPage';

const renderPage = (): void => {
  render(
    <MemoryRouter initialEntries={[`/patient/${PATIENT_ID}/docs`]}>
      <Routes>
        <Route path="/patient/:id/docs" element={<PatientDocumentsExplorerPage />} />
      </Routes>
    </MemoryRouter>
  );
};

describe('PatientDocumentsExplorerPage fax action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDocuments = [
      document(DOCUMENT_ID, 'Visit Note.pdf', '2026-05-02T00:00:00.000Z'),
      document(OLDER_DOCUMENT_ID, 'PhotoID.png', '2026-05-01T00:00:00.000Z'),
      document(ARCHIVE_ID, 'Medical Record.zip', '2026-04-01T00:00:00.000Z'),
    ];
  });

  it('sends the selected documents oldest first, listing an unsupported file without sending it', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select three' }));
    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));

    expect(mockUseSendDocuments.mock.calls.at(-1)?.[0]).toEqual({
      type: 'documents',
      patientId: PATIENT_ID,
      documentReferenceIds: [OLDER_DOCUMENT_ID, DOCUMENT_ID],
    });
    expect(mockOpen).toHaveBeenCalledTimes(1);
    const dialog = screen.getByTestId('send-documents-dialog');
    expect(dialog).toHaveAttribute('data-title', 'Send documents');
    expect(JSON.parse(dialog.getAttribute('data-documents')!)).toEqual([
      [ARCHIVE_ID, true],
      [OLDER_DOCUMENT_ID, false],
      [DOCUMENT_ID, false],
    ]);
  });

  it('clears the selection once a send from it is queued', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select three' }));
    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));
    act(() => mockOnQueued?.());

    expect(screen.getByTestId('selected-count')).toHaveTextContent('0');
  });

  it('leaves a new selection alone when an earlier send is queued after the dialog closed', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select three' }));
    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));
    const queuedEarlierSend = mockOnQueued;
    await user.click(screen.getByRole('button', { name: 'Select archive' }));
    act(() => queuedEarlierSend?.());

    expect(screen.getByTestId('selected-count')).toHaveTextContent('1');
  });

  it("lists a sent document's files that will be left out", async () => {
    mockDocuments = [
      document(DOCUMENT_ID, 'Visit Note.pdf & data.xml', '2026-05-02T00:00:00.000Z'),
      document(OLDER_DOCUMENT_ID, 'PhotoID.png', '2026-05-01T00:00:00.000Z'),
      document(ARCHIVE_ID, 'Medical Record.zip', '2026-04-01T00:00:00.000Z'),
    ];
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select three' }));
    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));

    expect(JSON.parse(screen.getByTestId('send-documents-dialog').getAttribute('data-omitted')!)).toEqual([
      [],
      [],
      ['data.xml'],
    ]);
  });

  it('asks for a selection instead of opening an empty dialog', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));

    expect(mockEnqueueSnackbar).toHaveBeenCalledWith('Please select the documents you want to send.', {
      variant: 'default',
    });
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('does not open the dialog when none of the selected documents can be sent', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select archive' }));
    await user.click(screen.getByTestId(dataTestIds.patientDocsPage.sendSelectedDocumentsButton));

    expect(mockEnqueueSnackbar).toHaveBeenCalledWith(expect.stringMatching(/None of the selected documents/), {
      variant: 'error',
    });
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('faxes only the document selected from its row, leaving the selection alone', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Select three' }));
    await user.click(screen.getByRole('button', { name: 'Fax document row' }));
    act(() => mockOnQueued?.());

    expect(mockUseSendDocuments.mock.calls.at(-1)?.[0]).toEqual({
      type: 'documents',
      patientId: PATIENT_ID,
      documentReferenceIds: [DOCUMENT_ID],
    });
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('send-documents-dialog')).toHaveAttribute('data-title', 'Send document');
    expect(screen.getByTestId('selected-count')).toHaveTextContent('3');
  });

  it('names no source until a row is picked', () => {
    render(
      <MemoryRouter initialEntries={[`/patient/${PATIENT_ID}/docs`]}>
        <Routes>
          <Route path="/patient/:id/docs" element={<PatientDocumentsExplorerPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(mockUseSendDocuments).toHaveBeenCalledWith(undefined);
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('still offers Send on a signed (read-only) visit, but not editing actions', () => {
    render(
      <MemoryRouter>
        <PatientDocumentsExplorer patientId={PATIENT_ID} uploadEncounterId="enc-1" readOnly />
      </MemoryRouter>
    );

    const row = screen.getByRole('button', { name: 'Fax document row' });
    expect(row).toHaveAttribute('data-can-send', 'true');
    expect(row).toHaveAttribute('data-can-rename', 'false');
  });
});
