import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PatientPaymentDTO } from 'utils/lib/types/api/patient-payment-types';
import { describe, expect, it, vi } from 'vitest';

const execute = vi.hoisted(() => vi.fn(() => Promise.resolve({})));

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehrZambda: { zambda: { execute } } }),
}));

import PaymentDetailsDialog from '../../src/components/dialogs/PaymentDetailsDialog';

const renderDialog = (payment: PatientPaymentDTO): void => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PaymentDetailsDialog
        open
        payment={payment}
        encounterId="enc-1"
        canManagePayments
        onPaymentChanged={() => Promise.resolve()}
        handleClose={() => undefined}
      />
    </QueryClientProvider>
  );
};

const base = {
  amountInCents: 4000,
  dateISO: '2026-10-21T15:00:00.000Z',
  fhirPaymentNotificationId: 'notice-1',
};

describe('PaymentDetailsDialog refund actions', () => {
  it.each<[string, PatientPaymentDTO]>([
    [
      'a card payment taken through a PaymentIntent',
      { ...base, paymentMethod: 'card', stripePaymentId: 'pi_1', stripePaymentMethodId: undefined },
    ],
    [
      'a terminal payment taken through a PaymentIntent',
      { ...base, paymentMethod: 'card-reader', stripePaymentId: 'pi_1' },
    ],
  ])('offers both refunds for %s', (_name, payment) => {
    renderDialog(payment);

    expect(screen.getByRole('button', { name: 'Refund Payment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record External Refund' })).toBeInTheDocument();
  });

  it.each<[string, PatientPaymentDTO]>([
    [
      'a card payment Stripe recorded as a bare charge',
      { ...base, paymentMethod: 'card', stripePaymentId: undefined, stripePaymentMethodId: undefined },
    ],
    ['a terminal payment Stripe recorded as a bare charge', { ...base, paymentMethod: 'card-reader' }],
  ])('offers no refund for %s', (_name, payment) => {
    renderDialog(payment);

    expect(screen.queryByRole('button', { name: 'Refund Payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record External Refund' })).not.toBeInTheDocument();
  });

  it('still offers a manual refund for a cash payment', () => {
    renderDialog({ ...base, paymentMethod: 'cash' });

    expect(screen.getByRole('button', { name: 'Record Refund' })).toBeInTheDocument();
  });

  it('puts Close last in the footer, after the refund actions', () => {
    renderDialog({ ...base, paymentMethod: 'card', stripePaymentId: 'pi_1', stripePaymentMethodId: undefined });

    const labels = screen.getAllByRole('button').map((button) => button.textContent);
    expect(labels.slice(-3)).toEqual(['Refund Payment', 'Record External Refund', 'Close']);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});

describe('PaymentDetailsDialog refund form validation', () => {
  it('shows what is missing instead of recording an external refund without a reason or medium', async () => {
    const user = userEvent.setup();
    execute.mockClear();
    renderDialog({ ...base, paymentMethod: 'card', stripePaymentId: 'pi_1', stripePaymentMethodId: undefined });

    await user.click(screen.getByRole('button', { name: 'Record External Refund' }));

    const submit = await screen.findByRole('button', { name: 'Record Refund' });
    expect(submit).toBeEnabled();
    expect(screen.queryByText('Reason is required')).not.toBeInTheDocument();

    await user.click(submit);

    expect(screen.getByText('Reason is required')).toBeInTheDocument();
    expect(screen.getByText('Select how the refund was made')).toBeInTheDocument();
    expect(execute).not.toHaveBeenCalled();
  });
});
