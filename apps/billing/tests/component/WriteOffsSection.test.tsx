import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClaimWriteOff } from 'utils/lib/types/data/billing/billing.types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addClaimWriteOff } from '../../src/api/api';
import { WriteOffsSection } from '../../src/components/WriteOffsSection';

vi.mock('../../src/api/api', () => ({
  addClaimWriteOff: vi.fn().mockResolvedValue(undefined),
  voidClaimWriteOff: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));

const NIO_ID = '7d1f9a2e-3c4b-4e5f-8a6b-1c2d3e4f5a6b';

const renderSection = (overrides: { writeOffs?: ClaimWriteOff[]; nonInsurancePayerFhirId?: string } = {}): void => {
  render(
    <WriteOffsSection
      claimId="claim-1"
      refetchClaim={vi.fn().mockResolvedValue(undefined)}
      writeOffs={overrides.writeOffs ?? []}
      balance={100}
      payerName="Aetna"
      payerId="60054"
      secondaryPayerName=""
      secondaryPayerId=""
      tertiaryPayerName=""
      tertiaryPayerId=""
      quaternaryPayerName=""
      quaternaryPayerId=""
      nonInsurancePayerName={'nonInsurancePayerFhirId' in overrides ? '' : 'Acme School District'}
      nonInsurancePayerFhirId={'nonInsurancePayerFhirId' in overrides ? overrides.nonInsurancePayerFhirId! : NIO_ID}
    />
  );
};

const chooseParty = (dialog: ReturnType<typeof within>, party: string): void => {
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: /Write-off For/ }));
  fireEvent.click(screen.getByRole('option', { name: party }));
};

describe('WriteOffsSection', () => {
  afterEach(() => vi.clearAllMocks());

  it("offers the claim's non-insurance payer for a Non-Insurance Organization write-off", async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    chooseParty(dialog, 'Non-Insurance Organization');

    const payer = dialog.getByRole('combobox', { name: /Non-Insurance Payer/ });
    expect(payer).toHaveTextContent('Acme School District');
    fireEvent.mouseDown(payer);
    expect(screen.getByRole('option', { name: 'Acme School District' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Aetna/ })).not.toBeInTheDocument();
  });

  it('sends the non-insurance payer with the write-off', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Amount/ }), { target: { value: '10' } });
    chooseParty(dialog, 'Non-Insurance Organization');
    fireEvent.change(dialog.getByLabelText(/Write-off Date/), { target: { value: '12/01/2026' } });
    fireEvent.mouseDown(dialog.getByRole('combobox', { name: /Reason/ }));
    fireEvent.click(screen.getAllByRole('option')[0]);
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(addClaimWriteOff).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ party: 'nio', payer: NIO_ID })
      )
    );
  });

  it('warns when the write-off exceeds the remaining claim balance', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Amount/ }), { target: { value: '130' } });

    expect(dialog.getByRole('img', { name: 'Write-off exceeds remaining claim balance' })).toBeInTheDocument();
  });

  it('does not warn when the write-off equals the remaining claim balance', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Amount/ }), { target: { value: '100' } });

    expect(dialog.queryByRole('img', { name: 'Write-off exceeds remaining claim balance' })).not.toBeInTheDocument();
  });

  it('offers only insurance payers for an Insurance write-off', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    chooseParty(dialog, 'Insurance');

    fireEvent.mouseDown(dialog.getByRole('combobox', { name: /Insurance \*/ }));
    expect(screen.getByRole('option', { name: 'Primary — Aetna' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Acme School District' })).not.toBeInTheDocument();
  });

  it('explains when the claim has no non-insurance payer', () => {
    renderSection({ nonInsurancePayerFhirId: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Write-off' }));
    const dialog = within(screen.getByRole('dialog'));
    chooseParty(dialog, 'Non-Insurance Organization');

    expect(dialog.getByText('This claim has no non-insurance payer')).toBeInTheDocument();
  });

  it("names a write-off's payer rather than showing its id", () => {
    renderSection({
      writeOffs: [
        {
          id: 'w1',
          date: '2026-12-01',
          amount: 10,
          party: 'nio',
          payer: NIO_ID,
          reason: '',
          note: '',
          status: 'active',
        },
      ],
    });
    expect(screen.getByRole('cell', { name: 'Acme School District' })).toBeInTheDocument();
  });
});
