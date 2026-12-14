import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RulesEngineType } from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  AddServiceLineInput,
  BillingRule,
  effectiveDiagnosisMode,
  RuleConditional,
  RuleConditionalSchema,
} from 'utils/lib/types/data/billing/rules-engine.schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConditionalEditor } from '../../src/components/rules/RuleBuilder';
import Rules from '../../src/pages/Rules';

const {
  getBillingRulesMock,
  saveBillingRulesMock,
  searchBillingNonInsuranceOrgsMock,
  searchBillingProvidersMock,
  searchBillingServicesMock,
  searchBillingTagsMock,
  stableClients,
} = vi.hoisted(() => ({
  getBillingRulesMock: vi.fn(),
  saveBillingRulesMock: vi.fn(),
  searchBillingNonInsuranceOrgsMock: vi.fn(),
  searchBillingProvidersMock: vi.fn(),
  searchBillingServicesMock: vi.fn(),
  searchBillingTagsMock: vi.fn(),
  stableClients: { oystehrZambda: {} },
}));

vi.mock('../../src/api/api', () => ({
  getBillingRules: getBillingRulesMock,
  saveBillingRules: saveBillingRulesMock,
  // PayerSelect (rendered for the payerId condition) searches payers on open/input, not on mount;
  // same for TagSelect (apply-tag action), ProcedureCodeAutocomplete (CPT inputs), and the
  // provider/facility/NIO reference pickers. ServiceSelect loads the service registry on mount.
  searchBillingNonInsuranceOrgs: searchBillingNonInsuranceOrgsMock,
  searchBillingPayers: () => Promise.resolve({ payers: [] }),
  searchBillingProcedureCodes: () => Promise.resolve({ codes: [] }),
  searchBillingProviders: searchBillingProvidersMock,
  searchBillingServiceFacilities: () => Promise.resolve({ facilities: [], total: 0, offset: 0, pageSize: 50 }),
  searchBillingServices: searchBillingServicesMock,
  searchBillingTags: searchBillingTagsMock,
}));

// The real hook returns a stable client (zustand store, set once); the mock must too, or effects
// keyed on the client identity refetch every render.
vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => stableClients,
}));

const ruleA: BillingRule = {
  id: 'rule-a',
  name: 'Remap legacy payer',
  description: 'If payer 123456 then set payer to 999999',
  enabled: true,
  conditional: {
    branches: [
      {
        condition: { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
        outcome: { type: 'actions', actions: [{ type: 'setField', field: 'payerId', value: '999999' }] },
      },
    ],
  },
};

// The page resolves its engine from the /rules/:engine route param, so mount it behind a real route.
function renderRules(engine: RulesEngineType = 'claim-submission'): ReactElement {
  return render(
    <MemoryRouter initialEntries={[`/rules/${engine}`]}>
      <Routes>
        <Route path="/rules/:engine" element={<Rules />} />
      </Routes>
    </MemoryRouter>
  ) as unknown as ReactElement;
}

describe('Rules list', () => {
  beforeEach(() => {
    getBillingRulesMock.mockReset();
    saveBillingRulesMock.mockReset();
  });

  it('renders the loaded rules and the terminal submission card', async () => {
    getBillingRulesMock.mockResolvedValue({ rules: [ruleA], versionId: 'v1' });
    renderRules();

    expect(await screen.findByText('Remap legacy payer')).toBeInTheDocument();
    expect(screen.getByText('Claim Submission Rules')).toBeInTheDocument();
    expect(screen.getByText('When all rules pass, the claim is submitted to the payer.')).toBeInTheDocument();
    expect(getBillingRulesMock).toHaveBeenCalledWith(expect.anything(), { engine: 'claim-submission' });
  });

  it("loads the routed engine's rules and describes its outcome", async () => {
    getBillingRulesMock.mockResolvedValue({ rules: [], versionId: 'v1' });
    renderRules('non-insurance-payer-pre-invoice');

    expect(await screen.findByText('Non-Insurance Payer Pre-Invoice Rules')).toBeInTheDocument();
    expect(
      screen.getByText('When all rules pass, the Non-insurance AR Status moves to Ready to invoice.')
    ).toBeInTheDocument();
    expect(getBillingRulesMock).toHaveBeenCalledWith(expect.anything(), { engine: 'non-insurance-payer-pre-invoice' });
  });

  it('shows the empty state when there are no rules', async () => {
    getBillingRulesMock.mockResolvedValue({ rules: [] });
    renderRules();

    expect(await screen.findByText('No rules yet')).toBeInTheDocument();
  });
});

// The editor reads and writes through react-hook-form, so tests mount it inside a real form. The
// submit button drives handleSubmit, mirroring RuleDetail's save.
function ConditionalForm({
  conditional,
  engine,
  onValid,
}: {
  conditional: RuleConditional;
  engine: RulesEngineType;
  onValid?: (data?: { conditional: RuleConditional }) => void;
}): ReactElement {
  const methods = useForm<{ conditional: RuleConditional }>({ defaultValues: { conditional } });
  return (
    <FormProvider {...methods}>
      <ConditionalEditor name="conditional" engine={engine} catalog={'claim'} />
      <button onClick={() => void methods.handleSubmit((data) => onValid?.(data))()}>Save</button>
    </FormProvider>
  );
}

describe('ConditionalEditor', () => {
  it('renders IF / THEN for a single-branch conditional', () => {
    render(<ConditionalForm conditional={ruleA.conditional} engine="claim-submission" />);
    expect(screen.getByText('IF')).toBeInTheDocument();
    expect(screen.getByText('THEN')).toBeInTheDocument();
  });

  it('uses the searchable payer picker (not a text field) for payerId in both the condition and the action', () => {
    render(<ConditionalForm conditional={ruleA.conditional} engine="claim-submission" />);
    // ruleA has a payerId condition and a setField-payerId action — both should be payer pickers.
    expect(screen.getAllByPlaceholderText(/Search payers/)).toHaveLength(2);
  });

  it('uses the searchable NIO picker for the non-insurance organization field in both the condition and the action', () => {
    searchBillingNonInsuranceOrgsMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({ organizations: [], total: 0 });
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'nonInsurancePayerId', operator: 'eq', value: 'nio-1' },
          outcome: { type: 'actions', actions: [{ type: 'setField', field: 'nonInsurancePayerId', value: '' }] },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);
    expect(screen.getAllByPlaceholderText(/Search non-insurance organizations/)).toHaveLength(2);
  });

  it('shows the name (not the id) of a stored NIO before any search has run', async () => {
    const nioId = '8f1f6f3e-1111-4222-8333-444455556666';
    searchBillingNonInsuranceOrgsMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [{ id: nioId, name: 'Acme Trucking', employer: true, active: false, contacts: [], covers: [] }],
      total: 1,
    });
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'nonInsurancePayerId', operator: 'eq', value: nioId },
          outcome: { type: 'actions', actions: [] },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    await waitFor(() =>
      expect(screen.getByPlaceholderText(/Search non-insurance organizations/)).toHaveValue('Acme Trucking')
    );
    expect(searchBillingNonInsuranceOrgsMock).toHaveBeenCalledWith(expect.anything(), { nioId });
  });

  it('offers directory organizations in the set-NIO picker and stores the organization id', async () => {
    searchBillingNonInsuranceOrgsMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [
        {
          id: '8f1f6f3e-1111-4222-8333-444455556666',
          name: 'Acme Trucking',
          employer: true,
          active: true,
          contacts: [],
          covers: [],
        },
      ],
      total: 1,
    });
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: { type: 'actions', actions: [{ type: 'setField', field: 'nonInsurancePayerId', value: '' }] },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    const input = screen.getByPlaceholderText(/Search non-insurance organizations/);
    fireEvent.mouseDown(input);
    // Generous timeout: the option waits on a 300ms-debounced fetch, slow enough to flake at 1s.
    fireEvent.click(await screen.findByRole('option', { name: 'Acme Trucking' }, { timeout: 5000 }));
    expect(searchBillingNonInsuranceOrgsMock).toHaveBeenCalledWith(expect.anything(), {});

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onValid).toHaveBeenCalled());
    const action = onValid.mock.calls[0][0].conditional.branches[0].outcome.actions[0];
    expect(action).toEqual({
      type: 'setField',
      field: 'nonInsurancePayerId',
      value: '8f1f6f3e-1111-4222-8333-444455556666',
    });
  });

  describe('service picker', () => {
    // The list holds service codes; the picker shows them the way the claims list does.
    beforeEach(() => {
      searchBillingServicesMock.mockReset();
      searchBillingServicesMock.mockResolvedValue({ services: [{ name: 'urgent-care' }, { name: 'workers-comp' }] });
    });

    it('offers the services on claims by the name the claims list shows, and stores the code', async () => {
      const conditional: RuleConditional = {
        branches: [
          { condition: { type: 'field', field: 'service', operator: 'eq', value: '' }, outcome: { type: 'noop' } },
        ],
      };
      const onValid = vi.fn();
      render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

      fireEvent.mouseDown(screen.getByPlaceholderText('Pick a service…'));
      expect(await screen.findByRole('option', { name: 'Urgent Care' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('option', { name: 'Workers Comp' }));
      expect(searchBillingServicesMock).toHaveBeenCalledWith(expect.anything(), {});

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(onValid).toHaveBeenCalled());
      expect(onValid.mock.calls[0][0].conditional.branches[0].condition).toEqual({
        type: 'field',
        field: 'service',
        operator: 'eq',
        value: 'workers-comp',
      });
    });

    it('picks only listed services: typing filters the list rather than adding a new one', async () => {
      const conditional: RuleConditional = {
        branches: [
          {
            condition: { type: 'all' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'service', value: '' }] },
          },
        ],
      };
      const onValid = vi.fn();
      const user = userEvent.setup();
      render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);
      const input = screen.getByPlaceholderText('Pick a service…');

      await user.type(input, 'Sports');
      expect(await screen.findByText('No options')).toBeInTheDocument();
      await user.clear(input);
      await user.type(input, 'work');
      await user.click(await screen.findByRole('option', { name: 'Workers Comp' }));

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(onValid).toHaveBeenCalled());
      expect(onValid.mock.calls[0][0].conditional.branches[0].outcome.actions[0]).toEqual({
        type: 'setField',
        field: 'service',
        value: 'workers-comp',
      });
    });

    it('shows a saved code as its service, and a value no listed service has as saved', async () => {
      const conditional: RuleConditional = {
        branches: [
          {
            condition: { type: 'field', field: 'service', operator: 'eq', value: 'workers-comp' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'service', value: 'sports-physicals' }] },
          },
        ],
      };
      render(<ConditionalForm conditional={conditional} engine="claim-submission" />);
      const [conditionInput, actionInput] = screen.getAllByPlaceholderText('Pick a service…');

      await waitFor(() => expect(conditionInput).toHaveValue('Workers Comp'));
      expect(actionInput).toHaveValue('Sports Physicals');
      // The saved code is that listed service, not a second "Workers Comp" in the list.
      fireEvent.mouseDown(conditionInput);
      expect(await screen.findAllByRole('option', { name: 'Workers Comp' })).toHaveLength(1);
    });

    it('collects listed services for "is one of", and Enter never removes one already picked', async () => {
      const conditional: RuleConditional = {
        branches: [
          {
            condition: { type: 'field', field: 'service', operator: 'in', value: ['urgent-care'] },
            outcome: { type: 'noop' },
          },
        ],
      };
      const onValid = vi.fn();
      const user = userEvent.setup();
      render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);
      const input = screen.getByPlaceholderText('Pick services…');

      await user.click(input);
      await user.click(await screen.findByRole('option', { name: 'Workers Comp' }));
      // MUI highlights the first picked service when the text matches it; Enter must not un-pick it.
      await user.type(input, 'Urgent{Enter}');

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(onValid).toHaveBeenCalled());
      expect(onValid.mock.calls[0][0].conditional.branches[0].condition.value).toEqual(['urgent-care', 'workers-comp']);
    });

    it('offers only whole-value operators: no contains, starts with or patterns', async () => {
      const conditional: RuleConditional = {
        branches: [
          { condition: { type: 'field', field: 'service', operator: 'eq', value: '' }, outcome: { type: 'noop' } },
        ],
      };
      render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

      fireEvent.mouseDown(screen.getByText('equals'));
      const offered = (await screen.findAllByRole('option')).map((option) => option.textContent);
      expect(offered).toEqual(['equals', 'does not equal', 'is one of', 'is not one of', 'is present', 'is empty']);
    });
  });

  it('renders line match and set controls for an update-service-lines action', () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: {
            type: 'actions',
            actions: [
              {
                type: 'updateServiceLines',
                match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
                set: { property: 'cptCode', value: '99214' },
              },
            ],
          },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);
    expect(screen.getAllByText('Lines to match').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Line property').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Set line property').length).toBeGreaterThan(0);
    expect(screen.getAllByText('New value').length).toBeGreaterThan(0);
    // Both the match and the set pickers display the selected line property's label.
    expect(screen.getAllByText('CPT code').length).toBeGreaterThan(0);
  });

  it('renders the line match and the selection note for an apply-charge-master-prices action', () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: {
            type: 'actions',
            actions: [{ type: 'applyChargeMasterPrices', match: { type: 'all' } }],
          },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);
    // The action picker shows the action, the reusable line-match editor renders, and the helper
    // text explains how the charge master is chosen.
    expect(screen.getByText('Apply charge master prices')).toBeInTheDocument();
    expect(screen.getAllByText('Lines to match').length).toBeGreaterThan(0);
    expect(screen.getByText(/best charge master/)).toBeInTheDocument();
  });

  it('renders the add-service-line form and blocks submit on missing required fields', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: {
            type: 'actions',
            actions: [{ type: 'addServiceLine', line: { cptCode: '', charges: '' } }],
          },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    expect(screen.getByLabelText(/CPT code/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Service date/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Save'));

    expect(await screen.findByText('CPT code is required')).toBeInTheDocument();
    expect(screen.getByText('Charges are required')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();
  });

  describe('add-service-line Diagnoses picker', () => {
    const addLineConditional = (line: AddServiceLineInput): RuleConditional => ({
      branches: [
        {
          condition: { type: 'all' },
          outcome: { type: 'actions', actions: [{ type: 'addServiceLine', line }] },
        },
      ],
    });
    const clearDiagnoses = (): void => {
      const picker = screen.getByLabelText('Diagnoses (optional)').closest('.MuiAutocomplete-root') as HTMLElement;
      fireEvent.click(within(picker).getByTitle('Clear'));
    };

    it('saves a cleared picker as blank, which the save schema accepts', async () => {
      const onValid = vi.fn();
      render(
        <ConditionalForm
          conditional={addLineConditional({ cptCode: '00210', charges: '1', diagnosisMode: 'primary' })}
          onValid={onValid}
          engine="claim-submission"
        />
      );
      expect(screen.getByLabelText('Diagnoses (optional)')).toHaveValue("Claim's primary diagnosis");

      clearDiagnoses();
      expect(screen.getByLabelText('Diagnoses (optional)')).toHaveValue('');

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(onValid).toHaveBeenCalled());
      const saved: RuleConditional = onValid.mock.calls[0][0].conditional;
      expect(saved).toEqual(addLineConditional({ cptCode: '00210', charges: '1', diagnosisMode: '' }));
      // RuleDetail sends the conditional as-is, and save-billing-rules parses it with this schema.
      expect(RuleConditionalSchema.safeParse(saved).success).toBe(true);
    });

    it('drops diagnosis pointers once the picker leaves "Specific diagnoses", so blank means the primary diagnosis', async () => {
      const onValid = vi.fn();
      render(
        <ConditionalForm
          conditional={addLineConditional({
            cptCode: '00210',
            charges: '1',
            diagnosisMode: 'specific',
            diagnosisPointers: '2',
          })}
          onValid={onValid}
          engine="claim-submission"
        />
      );
      expect(screen.getByLabelText(/Diagnosis pointers/)).toHaveValue('2');

      clearDiagnoses();
      expect(screen.queryByLabelText(/Diagnosis pointers/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(onValid).toHaveBeenCalled());
      const line: AddServiceLineInput = onValid.mock.calls[0][0].conditional.branches[0].outcome.actions[0].line;
      expect(line).toMatchObject({ diagnosisMode: '', diagnosisPointers: '' });
      expect(effectiveDiagnosisMode(line)).toBe('primary');
    });
  });

  it('blocks submit, highlights, and focuses an empty tag name instead of round-tripping to the server', async () => {
    const conditional: RuleConditional = {
      branches: [
        { condition: { type: 'all' }, outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: '' }] } },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    fireEvent.click(screen.getByText('Save'));

    expect(await screen.findByText('Tag name is required')).toBeInTheDocument();
    const tagInput = screen.getByLabelText(/Tag name/);
    await waitFor(() => expect(tagInput).toHaveFocus());
    expect(onValid).not.toHaveBeenCalled();
  });

  it('offers only existing tags (plus the built-in system-managed tags) in the apply-tag picker', async () => {
    searchBillingTagsMock.mockReset();
    searchBillingTagsMock.mockResolvedValue({ tags: [{ name: 'VIP', description: 'White-glove payers' }] });
    const conditional: RuleConditional = {
      branches: [
        { condition: { type: 'all' }, outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: '' }] } },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    // Opening the picker triggers the one-time tag fetch.
    fireEvent.mouseDown(screen.getByLabelText(/Tag name/));

    expect(await screen.findByRole('option', { name: /VIP/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Hold/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Auto Accident/ })).toBeInTheDocument();
    expect(searchBillingTagsMock).toHaveBeenCalledTimes(2);
  });

  it('renders a state dropdown (not free text) for state conditions', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'patient.state', operator: 'eq', value: 'CA' },
          outcome: { type: 'noop' },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    // The stored code renders with its full-name label, and the menu offers the other states.
    const display = screen.getByText('CA - California');
    fireEvent.mouseDown(display);
    expect(await screen.findByRole('option', { name: 'TX - Texas' })).toBeInTheDocument();
  });

  it('blocks submit on a checksum-invalid NPI and passes once corrected', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          // 1234567890 is 10 digits but fails the Luhn check digit.
          condition: { type: 'field', field: 'renderingProvider.npi', operator: 'eq', value: '1234567890' },
          outcome: { type: 'noop' },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(screen.getByLabelText('Value *')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText('NPI must be a valid 10-digit number with a correct check digit')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Value *'), { target: { value: '1234567893' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onValid).toHaveBeenCalled());
  });

  it('offers reference providers in the set-provider picker and stores the encoded reference', async () => {
    searchBillingProvidersMock.mockReset();
    searchBillingProvidersMock.mockResolvedValue({
      providers: [
        {
          id: 'org-1',
          kind: 'organization',
          name: 'New Billing Group',
          npi: '8888888888',
          renders: false,
          bills: true,
          isWorkingCopy: false,
        },
      ],
      total: 1,
      offset: 0,
      pageSize: 50,
    });
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: { type: 'actions', actions: [{ type: 'setField', field: 'billingProvider.ref', value: '' }] },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    const input = screen.getByPlaceholderText('Search providers…');
    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByRole('option', { name: /New Billing Group/ }));
    expect(searchBillingProvidersMock).toHaveBeenCalledWith(expect.anything(), { providerType: 'billing' });

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onValid).toHaveBeenCalled());
    const action = onValid.mock.calls[0][0].conditional.branches[0].outcome.actions[0];
    expect(action).toEqual({ type: 'setField', field: 'billingProvider.ref', value: 'Organization/org-1' });
  });

  it('blocks submit when a set-provider action has no provider picked', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: { type: 'actions', actions: [{ type: 'setField', field: 'renderingProvider.ref', value: '' }] },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    fireEvent.click(screen.getByText('Save'));

    expect(await screen.findByText('Value is required')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();
  });

  it('marks required value labels with an asterisk and leaves blank-on-purpose values unmarked', () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'insurance.memberId', operator: 'eq', value: 'A1' },
          outcome: {
            type: 'actions',
            actions: [
              { type: 'setField', field: 'serviceDate', value: '' },
              { type: 'setField', field: 'insurance.memberId', value: '' },
              { type: 'applyTag', tag: '' },
            ],
          },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    expect(screen.getByLabelText('Value *')).toBeInTheDocument();
    expect(screen.getByLabelText('Tag name *')).toBeInTheDocument();
    expect(screen.getByLabelText('New value *')).toBeInTheDocument();
    expect(screen.getByLabelText('New value')).toBeInTheDocument();
  });

  it('marks service-line value labels required except where blank means "clear"', () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'all' },
          outcome: {
            type: 'actions',
            actions: [
              {
                type: 'updateServiceLines',
                match: { type: 'field', property: 'charges', operator: 'gt', value: '0' },
                set: { property: 'modifiers', value: '', operation: 'set' },
              },
              {
                type: 'updateServiceLines',
                match: { type: 'all' },
                set: { property: 'modifiers', value: '25', operation: 'add' },
              },
              { type: 'addServiceLine', line: { cptCode: '', charges: '' } },
            ],
          },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    expect(screen.getByLabelText('Value *')).toBeInTheDocument();
    expect(screen.getByLabelText('Modifiers (comma-separated)')).toBeInTheDocument();
    expect(screen.getByLabelText('Modifier to add *')).toBeInTheDocument();
    expect(screen.getByLabelText('CPT code *')).toBeInTheDocument();
    expect(screen.getByLabelText('Charges *')).toBeInTheDocument();
    expect(screen.getByLabelText('Units (optional)')).toBeInTheDocument();
  });

  it('resets the value when the operator arity changes (is one of -> equals)', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'insurance.memberId', operator: 'in', value: ['A1', 'B2'] },
          outcome: { type: 'noop' },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    expect(screen.getByLabelText('Values (comma-separated) *')).toHaveValue('A1, B2');

    fireEvent.mouseDown(screen.getByText('is one of'));
    fireEvent.click(await screen.findByRole('option', { name: 'equals' }));

    // The stale list must not survive to be silently compared as its first entry.
    expect(screen.getByLabelText('Value *')).toHaveValue('');

    // Same-arity switches keep the value. (The closed menu stays mounted, so scope the reopen
    // to the combobox display rather than any text match.)
    fireEvent.change(screen.getByLabelText('Value *'), { target: { value: 'A1' } });
    const operatorDisplay = screen
      .getAllByText('equals')
      .find((element) => element.getAttribute('role') === 'combobox');
    fireEvent.mouseDown(operatorDisplay!);
    fireEvent.click(await screen.findByRole('option', { name: 'does not equal' }));
    expect(screen.getByLabelText('Value *')).toHaveValue('A1');
  });

  it('renders a free-text pattern input (not the option dropdown) for a regex operator on an enumerated field', () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'serviceFacility.posCode', operator: 'matches', value: '^2[0-3]$' },
          outcome: { type: 'noop' },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    // The POS field normally renders a select of CMS codes; in regex mode it's a plain pattern box.
    const pattern = screen.getByLabelText('Pattern *');
    expect(pattern).toHaveValue('^2[0-3]$');
    expect(screen.queryByText('20 - Urgent Care Facility')).not.toBeInTheDocument();
    expect(screen.getByText(/anchor with \^ and \$/)).toBeInTheDocument();
  });

  it('blocks submit on an uncompilable pattern and resets the value when regex-ness changes', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'insurance.memberId', operator: 'matches', value: 'XKD[0-9' },
          outcome: { type: 'noop' },
        },
      ],
    };
    const onValid = vi.fn();
    render(<ConditionalForm conditional={conditional} onValid={onValid} engine="claim-submission" />);

    fireEvent.click(screen.getByText('Save'));

    expect(await screen.findByText('Must be a valid regular expression')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();

    // Switching from a regex operator to a literal one drops the pattern — it is not a value.
    fireEvent.mouseDown(screen.getByText('matches pattern'));
    fireEvent.click(await screen.findByRole('option', { name: 'equals' }));
    expect(screen.getByLabelText('Value *')).toHaveValue('');
  });

  it('clears a stale value error when the condition property changes', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'renderingProvider.npi', operator: 'eq', value: 'abc' },
          outcome: { type: 'noop' },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByLabelText('Value *')).toHaveAttribute('aria-invalid', 'true'));

    // Switch the condition to a different property; the NPI error no longer applies to its value.
    fireEvent.mouseDown(screen.getByText('Rendering provider - NPI').parentElement!);
    // fireEvent.click((await screen.findAllByRole('option')).find((el) => el.textContent === 'Member ID')!);
    fireEvent.click((await screen.findAllByRole('option', { name: 'Member ID' }))[0]);

    await waitFor(() => expect(screen.getByLabelText('Value *')).not.toHaveAttribute('aria-invalid', 'true'));
  });

  it('prefixes the selected property with its group only when the label is ambiguous', async () => {
    const conditional: RuleConditional = {
      branches: [
        {
          condition: { type: 'field', field: 'secondaryInsurance.memberId', operator: 'eq', value: 'abc' },
          outcome: { type: 'noop' },
        },
        {
          condition: { type: 'field', field: 'billingProvider.taxId', operator: 'eq', value: '12-3456789' },
          outcome: { type: 'noop' },
        },
      ],
    };
    render(<ConditionalForm conditional={conditional} engine="claim-submission" />);

    expect(screen.getByText('Secondary insurance - Member ID')).toBeInTheDocument();
    expect(screen.getByText('Tax ID (TIN)', { selector: 'p' })).toBeInTheDocument();
  });

  it('does not show submit claim action for claim submission', async () => {
    render(
      <ConditionalForm
        conditional={{
          branches: [
            {
              condition: { type: 'all' },
              outcome: { type: 'actions', actions: [{ type: 'setField', field: 'claimId', value: '' }] },
            },
          ],
        }}
        engine="claim-submission"
      />
    );
    const combobox = screen
      .getAllByText('Set a property')
      .find((element) => element.getAttribute('role') === 'combobox');
    fireEvent.mouseDown(combobox!);
    await expect(async () => screen.findByRole('option', { name: 'Submit claim' })).rejects.toThrow();
  });

  it('shows submit claim action for post-adjudication', async () => {
    render(
      <ConditionalForm
        conditional={{
          branches: [
            {
              condition: { type: 'all' },
              outcome: { type: 'actions', actions: [{ type: 'setField', field: 'claimId', value: '' }] },
            },
          ],
        }}
        engine="post-adjudication"
      />
    );
    const postAdjCombobox = screen
      .getAllByText('Set a property')
      .find((element) => element.getAttribute('role') === 'combobox');
    fireEvent.mouseDown(postAdjCombobox!);
    await expect(screen.findByRole('option', { name: 'Submit claim' })).resolves.toBeDefined();
  });
});
