import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNioPortalStore } from '../../src/components/nio/nioPortalStore';
import {
  NonInsuranceOrganizationDetail,
  NonInsuranceOrganizationsList,
} from '../../src/pages/NonInsuranceOrganizations';

const {
  searchBillingNonInsuranceOrgsMock,
  createBillingNonInsuranceOrgMock,
  updateBillingNonInsuranceOrgMock,
  deleteBillingNonInsuranceOrgMock,
  searchBillingPayersMock,
  searchChargeItemDefinitionsMock,
  getChargeItemDefinitionMock,
} = vi.hoisted(() => ({
  searchBillingNonInsuranceOrgsMock: vi.fn(),
  createBillingNonInsuranceOrgMock: vi.fn(),
  updateBillingNonInsuranceOrgMock: vi.fn(),
  deleteBillingNonInsuranceOrgMock: vi.fn(),
  searchBillingPayersMock: vi.fn(),
  searchChargeItemDefinitionsMock: vi.fn(),
  getChargeItemDefinitionMock: vi.fn(),
}));

vi.mock('../../src/api/api', () => ({
  searchBillingNonInsuranceOrgs: searchBillingNonInsuranceOrgsMock,
  createBillingNonInsuranceOrg: createBillingNonInsuranceOrgMock,
  updateBillingNonInsuranceOrg: updateBillingNonInsuranceOrgMock,
  deleteBillingNonInsuranceOrg: deleteBillingNonInsuranceOrgMock,
  searchBillingPayers: searchBillingPayersMock,
  searchChargeItemDefinitions: searchChargeItemDefinitionsMock,
  getChargeItemDefinition: getChargeItemDefinitionMock,
}));

// A stable client object: the pages' fetch callbacks depend on oystehrZambda's identity, so a
// fresh object per render would refire their effects forever.
vi.mock('../../src/hooks/useAppClients', () => {
  const clients = { oystehrZambda: {} };
  return { useApiClients: () => clients };
});

const fedEx: NonInsuranceOrganizationItem = {
  id: 'nio-1',
  name: 'FedEx',
  employer: true,
  active: true,
  address: { line1: '1 Main St', city: 'Springfield', state: 'CA', zip: '90210' },
  contacts: [{ name: 'Jane Smith', title: 'Billing Manager' }],
  covers: [
    {
      category: 'workers-comp',
      billingMode: 'insurance',
      payer: { id: 'payer-1', name: 'Acme Insurance', payerId: 'PAYER123' },
    },
    { category: 'other', name: 'Medical Clearance', submission: { preferredMechanism: 'portal' } },
  ],
};

function renderList(): void {
  render(
    <MemoryRouter initialEntries={['/non-insurance-organizations']}>
      <NonInsuranceOrganizationsList />
    </MemoryRouter>
  );
}

describe('NonInsuranceOrganizationsList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [fedEx],
      total: 1,
      offset: 0,
      pageSize: 25,
    });
    searchBillingPayersMock.mockResolvedValue({ payers: [] });
  });

  it('lists organizations with type, covers, and address columns', async () => {
    renderList();

    // Generous timeout: the first grid render in a fresh jsdom is slow enough to flake at 1s.
    expect(await screen.findByText('FedEx', {}, { timeout: 5000 })).toBeInTheDocument();
    // Horns & Hooves, the prototype's example employer, is listed too.
    expect(screen.getAllByText('Employer')).toHaveLength(2);
    expect(screen.getByText('Horns & Hooves')).toBeInTheDocument();
    // The address column sits far enough right that jsdom's viewport virtualizes it away, so the
    // formatted address is asserted on the detail view instead.
    expect(screen.getByText('Workers Comp, Other')).toBeInTheDocument();
  });

  it('adds and removes contacts in the dialog', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('FedEx');

    await user.click(screen.getByRole('button', { name: /add organization/i }));
    const dialog = within(screen.getByRole('dialog'));

    expect(dialog.getByText('No contacts added yet.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: /add contact/i }));
    await user.click(dialog.getByRole('button', { name: /add contact/i }));
    expect(dialog.getByText('Contact 1')).toBeInTheDocument();
    expect(dialog.getByText('Contact 2')).toBeInTheDocument();

    await user.click(dialog.getByRole('button', { name: 'Remove contact 2' }));
    expect(dialog.queryByText('Contact 2')).not.toBeInTheDocument();
  });

  it('saves the mapped input and opens the new organization', async () => {
    const user = userEvent.setup();
    createBillingNonInsuranceOrgMock.mockResolvedValue({ id: 'nio-new' });
    render(
      <MemoryRouter initialEntries={['/non-insurance-organizations']}>
        <Routes>
          <Route path="/non-insurance-organizations" element={<NonInsuranceOrganizationsList />} />
          <Route path="/non-insurance-organizations/nio-new" element={<div>new organization page</div>} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByText('FedEx');

    await user.click(screen.getByRole('button', { name: /add organization/i }));
    const dialog = within(screen.getByRole('dialog'));

    await user.type(dialog.getByLabelText('Organization Name *'), 'UPS');
    await user.click(dialog.getByRole('combobox', { name: 'Organization Type' }));
    await user.click(await screen.findByRole('option', { name: 'Employer' }));
    await user.type(dialog.getByLabelText('Industry'), 'Logistics');

    await user.click(dialog.getByRole('button', { name: /add contact/i }));
    await user.type(dialog.getByLabelText('Name *'), 'Jane Smith');
    await user.type(dialog.getByLabelText('Title'), 'Billing Manager');

    await user.click(dialog.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('new organization page')).toBeInTheDocument();
    // Fields the organization record has no place for yet are not sent.
    expect(createBillingNonInsuranceOrgMock).toHaveBeenCalledWith(expect.anything(), {
      name: 'UPS',
      employer: true,
      contacts: [{ name: 'Jane Smith', title: 'Billing Manager' }],
    });
    expect(useNioPortalStore.getState().byOrganization['nio-new'].profile.industry).toBe('Logistics');
  });

  it('does not save without the required organization name', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('FedEx');

    await user.click(screen.getByRole('button', { name: /add organization/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByLabelText('Organization Name *')).toBeInvalid());
    expect(createBillingNonInsuranceOrgMock).not.toHaveBeenCalled();
  });
});

describe('NonInsuranceOrganizationDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useNioPortalStore.setState({ byOrganization: {} });
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [fedEx],
      total: 1,
      offset: 0,
      pageSize: 50,
    });
    searchBillingPayersMock.mockResolvedValue({ payers: [] });
    updateBillingNonInsuranceOrgMock.mockResolvedValue({ id: 'nio-1' });
    searchChargeItemDefinitionsMock.mockResolvedValue({
      items: [
        { id: 'cm-1', type: 'charge-master', name: 'Insurance rates', status: 'active', default: 'insurance' },
        { id: 'cm-2', type: 'charge-master', name: 'OccMed rates', status: 'active', default: 'non-insurance' },
      ],
      total: 2,
      offset: 0,
      pageSize: 100,
    });
    getChargeItemDefinitionMock.mockResolvedValue({
      id: 'cm-2',
      type: 'charge-master',
      name: 'OccMed rates',
      status: 'active',
      procedureCodes: [
        { code: 'DOT01', description: 'DOT Physical', amount: 145 },
        { code: 'UDS05', description: 'Rapid 5 Panel Drug Screen', amount: 50 },
      ],
    });
  });

  async function renderDetail(): Promise<void> {
    render(
      <MemoryRouter initialEntries={['/non-insurance-organizations/nio-1']}>
        <Routes>
          <Route path="/non-insurance-organizations/:id" element={<NonInsuranceOrganizationDetail />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByText('Organization Profile');
  }

  async function openTab(name: string): Promise<ReturnType<typeof within>> {
    await userEvent.click(screen.getByRole('tab', { name }));
    return within(screen.getByRole('tabpanel', { name }));
  }

  it('shows the organization boxes above the settings tabs', async () => {
    await renderDetail();

    for (const title of ['Details', 'Branding', 'Communications', 'Organization Profile']) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    expect(screen.getByText('1 Main St, Springfield, CA 90210')).toBeInTheDocument();
    expect(screen.getByText('Jane Smith — Billing Manager')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Users',
      'Billing',
      'Services',
      'Permissions',
    ]);
  });

  it('hides the tabs while editing, and saves with the stored nioId and covers', async () => {
    const user = userEvent.setup();
    await renderDetail();

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    const nameField = screen.getByLabelText('Organization Name *');
    await user.clear(nameField);
    await user.type(nameField, 'FedEx Ground');
    await user.type(screen.getByLabelText('Industry'), 'Logistics');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateBillingNonInsuranceOrgMock).toHaveBeenCalledTimes(1));
    const [, payload] = updateBillingNonInsuranceOrgMock.mock.calls[0];
    expect(payload).toEqual({
      nioId: 'nio-1',
      name: 'FedEx Ground',
      employer: true,
      address: fedEx.address,
      contacts: fedEx.contacts,
      covers: [
        { category: 'workers-comp', billingMode: 'insurance', payerId: 'payer-1' },
        { category: 'other', name: 'Medical Clearance', submission: { preferredMechanism: 'portal' } },
      ],
    });
    // Initial fetch + refetch after save, back in display mode.
    await waitFor(() => expect(searchBillingNonInsuranceOrgsMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Logistics')).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
  });

  it('shows stored coverage in the Billing tab and saves a change to the organization record', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Billing');

    expect(panel.getByRole('switch', { name: 'Workers Compensation Services' })).toBeChecked();
    expect(panel.getByLabelText('Insurance Payer')).toHaveValue('Acme Insurance (PAYER123)');
    expect(panel.getByRole('switch', { name: 'Occupational Medicine Services' })).not.toBeChecked();

    await user.click(panel.getByRole('switch', { name: 'Occupational Medicine Services' }));
    await user.click(panel.getByRole('button', { name: 'Save Billing' }));

    await waitFor(() => expect(updateBillingNonInsuranceOrgMock).toHaveBeenCalledTimes(1));
    expect(updateBillingNonInsuranceOrgMock.mock.calls[0][1].covers).toEqual([
      { category: 'workers-comp', billingMode: 'insurance', payerId: 'payer-1' },
      { category: 'occupational-medicine' },
      { category: 'other', name: 'Medical Clearance', submission: { preferredMechanism: 'portal' } },
    ]);
  });

  it('leaves the organization record alone when the new payer cannot be stored in it', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Billing');

    // Workers comp, then other.
    await user.click(panel.getAllByRole('combobox', { name: 'Who Pays for the Visit' })[1]);
    await user.click(await screen.findByRole('option', { name: 'Patient' }));
    await user.click(panel.getByRole('button', { name: 'Save Billing' }));

    await waitFor(() => expect(panel.getByRole('button', { name: 'Save Billing' })).toBeDisabled());
    expect(panel.getByText(/patient pays the clinic directly/i)).toBeInTheDocument();
    expect(updateBillingNonInsuranceOrgMock).not.toHaveBeenCalled();
  });

  it('requires a name for a TPA that is not listed', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Billing');

    await user.click(panel.getAllByRole('combobox', { name: 'Who Pays for the Visit' })[0]);
    await user.click(await screen.findByRole('option', { name: 'Third Party Administrator' }));
    await user.click(panel.getByRole('checkbox', { name: /not listed/i }));
    await user.click(panel.getByRole('button', { name: 'Save Billing' }));
    await waitFor(() => expect(panel.getByLabelText('Organization Name *')).toBeInvalid());

    await user.type(panel.getByLabelText('Organization Name *'), 'Acme Administrators');
    await user.type(panel.getByLabelText('Delivery Email *'), 'billing@example.com');
    await user.click(panel.getByRole('button', { name: 'Save Billing' }));
    await waitFor(() => expect(panel.getByRole('button', { name: 'Save Billing' })).toBeDisabled());
    expect(panel.getByLabelText('Organization Name *')).toHaveValue('Acme Administrators');
    expect(updateBillingNonInsuranceOrgMock).not.toHaveBeenCalled();
  });

  it('offers only TPA organizations, examples included, as the third party administrator', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Billing');
    const acme = { ...fedEx, id: 'nio-2', name: 'Acme TPA', employer: false, organizationType: 'tpa' };
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({ organizations: [acme], total: 1, offset: 0, pageSize: 50 });

    await user.click(panel.getAllByRole('combobox', { name: 'Who Pays for the Visit' })[0]);
    await user.click(await screen.findByRole('option', { name: 'Third Party Administrator' }));
    await user.click(panel.getByRole('combobox', { name: 'Third Party Administrator *' }));

    expect(await screen.findByRole('option', { name: 'Acme TPA' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'CorVel Corporation' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Horns & Hooves' })).not.toBeInTheDocument();
    expect(searchBillingNonInsuranceOrgsMock).toHaveBeenLastCalledWith(expect.anything(), { tpa: true });
  });

  it('adds a card on file, keeping only its last four digits', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Billing');

    await user.click(panel.getByRole('button', { name: 'Add Card' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Name on Card *'), 'FedEx');
    await user.type(dialog.getByLabelText('Card Number *'), '4242 4242 4242 4242');
    await user.type(dialog.getByLabelText('Expiration (MM/YY) *'), '12/27');
    await user.type(dialog.getByLabelText('CVC *'), '123');
    await user.click(dialog.getByRole('button', { name: 'Add Card' }));

    expect(await panel.findByText('Card •••• 4242 (exp 12/27)')).toBeInTheDocument();
    expect(panel.getByText('Default')).toBeInTheDocument();
    expect(JSON.stringify(useNioPortalStore.getState())).not.toContain('4242 4242');
  });

  it('enables services from the non-insurance charge master', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Services');

    await user.click(await panel.findByRole('checkbox', { name: 'Enable DOT Physical' }));
    expect(getChargeItemDefinitionMock.mock.calls[0][1].chargeItemDefinitionId).toBe('cm-2');
    await user.click(panel.getByRole('button', { name: 'Save Services' }));
    expect(useNioPortalStore.getState().byOrganization['nio-1'].enabledServices).toEqual(['DOT01']);
    expect(panel.getByRole('button', { name: 'Save Services' })).toBeDisabled();
  });

  it('saves which request types the organization is allowed to make', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Permissions');

    await user.click(panel.getByRole('checkbox', { name: 'All request types' }));
    await user.click(panel.getByRole('checkbox', { name: 'Workers Compensation' }));
    await user.click(panel.getByRole('button', { name: 'Save Permissions' }));
    const { requestTypes } = useNioPortalStore.getState().byOrganization['nio-1'];
    expect(requestTypes).toContain('pre-employment');
    expect(requestTypes).not.toContain('workers-comp');
  });

  it('invites a user, then disables them', async () => {
    const user = userEvent.setup();
    await renderDetail();
    const panel = await openTab('Users');

    await user.click(panel.getByRole('button', { name: 'Invite User' }));
    await user.type(screen.getByLabelText('Full Name *'), 'Jordan Smith');
    await user.type(screen.getByLabelText('Email *'), 'jordan@example.com');
    await user.click(screen.getByRole('button', { name: 'Invite' }));

    await user.click(await panel.findByText('Jordan Smith'));
    await user.click(screen.getByRole('button', { name: 'Disable User' }));
    expect(await panel.findByText('No active users')).toBeInTheDocument();
  });
});
