import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BillingInvoiceListItem } from 'utils/lib/types/data/billing/billing.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InvoicesList from '../../src/pages/InvoicesList';
import { findTableRow, getTableRow, tableHeaders } from './dataTableQueries';

const { searchBillingInvoicesMock, downloadTextFileMock } = vi.hoisted(() => ({
  searchBillingInvoicesMock: vi.fn(),
  downloadTextFileMock: vi.fn(),
}));

vi.mock('../../src/api/api', () => ({
  searchBillingInvoices: searchBillingInvoicesMock,
  searchBillingServiceFacilities: () =>
    Promise.resolve({ facilities: [{ id: 'facility-1', name: 'Main Clinic' }], total: 1, offset: 0, pageSize: 50 }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));
vi.mock('../../src/utils/downloadFile', () => ({ downloadTextFile: downloadTextFileMock }));

const invoice: BillingInvoiceListItem = {
  id: 'inv-1',
  status: 'issued',
  issueDate: '2026-10-29T15:00:00.000Z',
  dueDate: '2026-11-05',
  amount: 3.5,
  patientId: 'billing-pat-1',
  patientName: 'Patientlastname, Sam',
  claimId: 'claim-1',
  serviceDate: '2026-09-20',
  hostedInvoiceUrl: 'https://pay.test/in_1',
};

const nioInvoice: BillingInvoiceListItem = {
  id: 'inv-nio',
  status: 'issued',
  issueDate: '2026-10-03T15:00:00.000Z',
  dueDate: '2026-10-10',
  amount: 320,
  patientName: '',
  serviceDate: '',
  kind: 'nio',
  number: 'INV-00042',
  recipient: {
    id: 'nio-1',
    name: 'Acme Health Services',
  },
  balance: 320,
  pastDue: true,
};

function renderList(): void {
  render(
    <MemoryRouter initialEntries={['/invoices']}>
      <Routes>
        <Route path="/invoices" element={<InvoicesList />} />
        <Route path="/invoices/:id" element={<div>invoice page</div>} />
        <Route path="/claims/:id" element={<div>claim page</div>} />
        <Route path="/patients/:id" element={<div>patient page</div>} />
        <Route path="/non-insurance-organizations/:id" element={<div>nio page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('InvoicesList', () => {
  beforeEach(() => {
    downloadTextFileMock.mockReset();
    searchBillingInvoicesMock.mockReset().mockResolvedValue({ invoices: [invoice], total: 1, offset: 0, pageSize: 25 });
  });

  it('lists sent invoices with a link to the Stripe page and opens the claim on click', async () => {
    renderList();

    const row = within(await findTableRow('inv-1'));
    // the last column has no header
    expect(tableHeaders()).toBe('Billed to|Date of Service|Amount|Issued|Due|Status|Invoice|');
    expect(row.getByText('Patientlastname, Sam')).toBeInTheDocument();
    expect(row.getByText('$3.50')).toBeInTheDocument();
    expect(row.getByText('09/20/2026')).toBeInTheDocument();
    expect(row.getByText('10/29/2026')).toBeInTheDocument();
    expect(row.getByText('11/05/2026')).toBeInTheDocument();
    expect(row.getByText('Open')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'View' })).toHaveAttribute('href', 'https://pay.test/in_1');

    fireEvent.click(getTableRow('inv-1'));
    expect(await screen.findByText('claim page')).toBeInTheDocument();
  });

  it('opens the billing patient page without also opening the claim', async () => {
    renderList();

    const link = await screen.findByRole('link', { name: 'Patientlastname, Sam' });
    expect(link).toHaveAttribute('href', '/patients/billing-pat-1');

    fireEvent.click(link);

    expect(await screen.findByText('patient page')).toBeInTheDocument();
    expect(screen.queryByText('claim page')).not.toBeInTheDocument();
  });

  it('shows an NIO invoice under its payer, past due and without a statement', async () => {
    searchBillingInvoicesMock.mockResolvedValue({
      invoices: [invoice, nioInvoice],
      total: 2,
      offset: 0,
      pageSize: 25,
    });
    renderList();

    const nioRow = within(await findTableRow('inv-nio'));
    const payer = nioRow.getByRole('link', { name: 'Acme Health Services' });
    expect(payer).toHaveAttribute('href', '/non-insurance-organizations/nio-1');
    expect(nioRow.getByText('Past due')).toBeInTheDocument();
    expect(nioRow.queryByRole('button', { name: 'Statement' })).not.toBeInTheDocument();
    const patientRow = within(getTableRow('inv-1'));
    expect(patientRow.getByRole('button', { name: 'Statement' })).toBeInTheDocument();
  });

  it('opens the details of an NIO invoice instead of a claim', async () => {
    searchBillingInvoicesMock.mockResolvedValue({
      invoices: [nioInvoice],
      total: 1,
      offset: 0,
      pageSize: 25,
    });
    renderList();

    const nioRow = await findTableRow('inv-nio');
    fireEvent.click(nioRow);

    expect(await screen.findByText('invoice page')).toBeInTheDocument();
    expect(screen.queryByText('claim page')).not.toBeInTheDocument();
  });

  it('gives an NIO invoice a focusable link to its details page', async () => {
    searchBillingInvoicesMock.mockResolvedValue({
      invoices: [nioInvoice],
      total: 1,
      offset: 0,
      pageSize: 25,
    });
    renderList();

    const nioRow = within(await findTableRow('inv-nio'));
    const view = nioRow.getByRole('link', { name: 'View' });
    expect(view).toHaveAttribute('href', '/invoices/inv-nio');
  });

  it('exports a past-due NIO invoice as past due, under its payer', async () => {
    renderList();
    await findTableRow('inv-1');
    searchBillingInvoicesMock.mockReset().mockResolvedValueOnce({
      invoices: [nioInvoice],
      total: 1,
    });

    const exportButton = screen.getByRole('button', { name: 'Export' });
    fireEvent.click(exportButton);

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalledOnce());
    const [, csv] = downloadTextFileMock.mock.calls[0];
    expect(csv).toContain('Acme Health Services,,');
    expect(csv).toContain(',Past due,');
  });

  it('asks for the first page of the chosen status', async () => {
    renderList();
    await findTableRow('inv-1');

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Status' }));
    fireEvent.click(screen.getByRole('option', { name: 'Paid' }));

    await waitFor(() =>
      expect(searchBillingInvoicesMock).toHaveBeenLastCalledWith(expect.anything(), {
        status: 'balanced',
        searchText: undefined,
        facilityId: undefined,
        issuedFrom: undefined,
        issuedTo: undefined,
        offset: 0,
        pageSize: 25,
      })
    );
  });

  it('asks for the invoices of the chosen facility', async () => {
    renderList();
    await findTableRow('inv-1');

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Facility' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Main Clinic' }));

    await waitFor(() =>
      expect(searchBillingInvoicesMock).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ facilityId: 'facility-1', offset: 0 })
      )
    );
  });

  it('exports every page using the selected filters', async () => {
    renderList();
    await findTableRow('inv-1');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Status' }));
    fireEvent.click(screen.getByRole('option', { name: 'Paid' }));
    await waitFor(() => expect(searchBillingInvoicesMock).toHaveBeenCalledTimes(2));

    searchBillingInvoicesMock
      .mockReset()
      .mockResolvedValueOnce({ invoices: [{ ...invoice, status: 'balanced' }], total: 2 })
      .mockResolvedValueOnce({ invoices: [{ ...invoice, id: 'inv-2', patientName: 'Second Patient' }], total: 2 });

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalledOnce());
    expect(searchBillingInvoicesMock).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ status: 'balanced', offset: 0, pageSize: 100 })
    );
    expect(searchBillingInvoicesMock).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ status: 'balanced', offset: 1, pageSize: 100 })
    );
    const [filename, csv] = downloadTextFileMock.mock.calls[0];
    expect(filename).toBe('invoices.csv');
    expect(csv.split('\n')).toHaveLength(3);
    expect(csv).toContain('"Patientlastname, Sam",billing-pat-1,09/20/2026,3.50,10/29/2026,11/05/2026,Paid');
    expect(csv).toContain('Second Patient');
  });

  it('does not download a partial export when a later page fails', async () => {
    renderList();
    await findTableRow('inv-1');
    searchBillingInvoicesMock
      .mockReset()
      .mockResolvedValueOnce({ invoices: [invoice], total: 2 })
      .mockRejectedValueOnce(new Error('Export failed'));

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Export failed');
    expect(downloadTextFileMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  });
});
