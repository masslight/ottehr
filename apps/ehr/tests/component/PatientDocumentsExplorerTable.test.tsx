import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/hooks/usePatientVisitOptions', () => ({
  usePatientVisitOptions: () => ({ visitsByEncounterId: new Map() }),
}));

import {
  DocumentTableActions,
  PatientDocumentsExplorerTable,
} from '../../src/features/visits/shared/components/patient/docs/PatientDocumentsExplorerTable';
import { PatientDocumentAttachment, PatientDocumentInfo } from '../../src/hooks/useGetPatientDocs';

const makeDocument = (
  id: string,
  fileName: string,
  typeCodes?: string[],
  attachment: Partial<PatientDocumentAttachment> = {}
): PatientDocumentInfo => ({
  id,
  typeCodes,
  docName: fileName,
  whenAddedDate: '2026-05-05T00:00:00.000Z',
  attachments: [{ title: fileName, z3Url: `https://z3.example/${fileName}`, ...attachment }],
});

const makeActions = (overrides: Partial<DocumentTableActions> = {}): DocumentTableActions => ({
  isActionAllowed: () => true,
  onDocumentDownload: vi.fn().mockResolvedValue(undefined),
  onDocumentSend: vi.fn(),
  onDocumentRename: vi.fn().mockResolvedValue(undefined),
  onDocumentDelete: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

const renderTable = (documents: PatientDocumentInfo[], actions: DocumentTableActions): void => {
  render(
    <PatientDocumentsExplorerTable
      isLoadingDocs={false}
      documents={documents}
      documentTableActions={actions}
      patientId="patient-1"
      selectedDocumentIds={[]}
      onSelectedDocumentIdsChange={vi.fn()}
    />
  );
};

describe('PatientDocumentsExplorerTable', () => {
  it('lets the user tick documents and hands the selection back to the caller', () => {
    const onSelectedDocumentIdsChange = vi.fn();
    render(
      <PatientDocumentsExplorerTable
        isLoadingDocs={false}
        documents={[makeDocument('doc-1', 'visit-note.pdf'), makeDocument('doc-2', 'lab-result.pdf')]}
        documentTableActions={makeActions()}
        patientId="patient-1"
        selectedDocumentIds={['doc-2']}
        onSelectedDocumentIdsChange={onSelectedDocumentIdsChange}
      />
    );

    const rowOf = (fileName: string): HTMLElement => screen.getByText(fileName).closest('tr') as HTMLElement;
    expect(within(rowOf('lab-result.pdf')).getByRole('checkbox')).toBeChecked();
    expect(within(rowOf('visit-note.pdf')).getByRole('checkbox')).not.toBeChecked();

    // clicking a row is not ticking it
    fireEvent.click(rowOf('visit-note.pdf'));
    expect(onSelectedDocumentIdsChange).not.toHaveBeenCalled();

    fireEvent.click(within(rowOf('visit-note.pdf')).getByRole('checkbox'));
    expect(onSelectedDocumentIdsChange).toHaveBeenLastCalledWith(['doc-2', 'doc-1']);
  });

  it('faxes the row the user picked', async () => {
    const onDocumentSend = vi.fn();
    const user = userEvent.setup();
    renderTable([makeDocument('doc-1', 'visit-note.pdf')], makeActions({ onDocumentSend }));

    await user.click(screen.getByRole('button', { name: 'Send Document' }));

    expect(onDocumentSend).toHaveBeenCalledWith('doc-1');
  });

  it('offers the fax action only for documents a fax can carry', () => {
    renderTable(
      [
        makeDocument('doc-1', 'visit-note.pdf'),
        makeDocument('doc-2', 'medical_record_black_oliver.zip', ['medical-record-export']),
        makeDocument('doc-3', 'FaxPacket.pdf', ['fax-packet']),
      ],
      makeActions()
    );

    // Generated archives and prior fax packets are audit/export artifacts, not new source documents.
    expect(screen.getAllByRole('button', { name: 'Send Document' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(3);
  });

  it('offers the fax action on the stored content type when the URL has no extension', () => {
    renderTable(
      [makeDocument('doc-1', 'scan', undefined, { z3Url: 'https://z3.example/scan', contentType: 'image/png' })],
      makeActions()
    );

    expect(screen.getByRole('button', { name: 'Send Document' })).toBeInTheDocument();
  });

  it('withholds the fax action when only the display title looks faxable', () => {
    // The server decides on the stored attachment, so a title that merely ends in .pdf must not
    // offer an action the send would then drop.
    renderTable(
      [makeDocument('doc-1', 'record.pdf', undefined, { z3Url: 'https://z3.example/record', contentType: undefined })],
      makeActions()
    );

    expect(screen.queryByRole('button', { name: 'Send Document' })).not.toBeInTheDocument();
  });

  it('hides the fax action when the caller disallows it', () => {
    renderTable(
      [makeDocument('doc-1', 'visit-note.pdf')],
      makeActions({ isActionAllowed: (_id, actionType) => actionType !== 'ActionSend' })
    );

    expect(screen.queryByRole('button', { name: 'Send Document' })).not.toBeInTheDocument();
  });

  it('opens a document in a new tab from its name, reserving the tab inside the click', async () => {
    const reservedTab = { close: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(reservedTab as unknown as Window);
    const onDocumentDownload = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderTable([makeDocument('doc-1', 'cbc results.pdf')], makeActions({ onDocumentDownload }));

    await user.click(screen.getByRole('button', { name: 'cbc results.pdf' }));

    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(onDocumentDownload).toHaveBeenCalledWith('doc-1', { targetTab: reservedTab, skipRelated: true });
    await Promise.resolve();
    expect(reservedTab.close).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('shows the name as plain text when the document cannot be opened', () => {
    renderTable([makeDocument('doc-1', 'cbc results.pdf')], makeActions({ isActionAllowed: () => false }));

    expect(screen.queryByRole('button', { name: 'cbc results.pdf' })).toBeNull();
    expect(screen.getByText('cbc results.pdf')).toBeInTheDocument();
  });

  it('in picker mode drops the Action column, opens a document from its name and keeps hidden rows selected', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const actions = makeActions();
    const onSelectedDocumentIdsChange = vi.fn();
    render(
      <PatientDocumentsExplorerTable
        isLoadingDocs={false}
        documents={[makeDocument('doc-1', 'visit-note.pdf')]}
        documentTableActions={actions}
        patientId="patient-1"
        selectedDocumentIds={['doc-hidden']}
        onSelectedDocumentIdsChange={onSelectedDocumentIdsChange}
        pickerMode
      />
    );

    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send Document' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'visit-note.pdf' }));
    expect(actions.onDocumentDownload).toHaveBeenCalledWith('doc-1', expect.objectContaining({ skipRelated: true }));
    // the selected document is filtered out of view, and stays selected
    expect(onSelectedDocumentIdsChange).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('outside picker mode keeps the Action column and deselects documents that are no longer listed', () => {
    const onSelectedDocumentIdsChange = vi.fn();
    render(
      <PatientDocumentsExplorerTable
        isLoadingDocs={false}
        documents={[makeDocument('doc-1', 'visit-note.pdf')]}
        documentTableActions={makeActions()}
        patientId="patient-1"
        selectedDocumentIds={['doc-1', 'doc-gone']}
        onSelectedDocumentIdsChange={onSelectedDocumentIdsChange}
      />
    );

    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(onSelectedDocumentIdsChange).toHaveBeenLastCalledWith(['doc-1']);
  });
});
