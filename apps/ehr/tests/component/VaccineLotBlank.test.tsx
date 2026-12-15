import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { describe, expect, it, vi } from 'vitest';
import { VaccineLotBlank } from '../../src/features/immunization/components/VaccineLotBlank';

const lot = (id: string, overrides: Partial<InventoryLot> = {}): InventoryLot => ({
  id,
  catalogMedicationId: 'catalog-115',
  locationId: 'loc-1',
  lotNumber: id.toUpperCase(),
  expirationDate: '2099-01-31',
  ndc: '58160-0842-11',
  manufacturer: 'GlaxoSmithKline Biologicals',
  mvx: 'SKB',
  fundingSource: 'private',
  onHand: 5,
  unit: 'dose',
  status: 'active',
  ...overrides,
});

const LATER = lot('b2', { expirationDate: '2099-06-30', fundingSource: 'vfc' });
const EXPIRED = lot('x9', { expirationDate: '2020-01-31', onHand: 1 });
const SOONER = lot('a1', { expirationDate: '2099-01-31' });

const renderBlank = ({
  lots = [LATER, EXPIRED, SOONER],
  value,
  isPicked = () => false,
}: { lots?: InventoryLot[]; value?: string; isPicked?: (lot: InventoryLot) => boolean } = {}): {
  onPick: ReturnType<typeof vi.fn>;
  onType: ReturnType<typeof vi.fn>;
  user: ReturnType<typeof userEvent.setup>;
} => {
  const onPick = vi.fn();
  const onType = vi.fn();
  render(
    <VaccineLotBlank
      lots={lots}
      value={value}
      isPicked={isPicked}
      onPick={onPick}
      onType={onType}
      dataTestId="lot-blank"
    />
  );
  return { onPick, onType, user: userEvent.setup() };
};

const open = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
  await user.click(screen.getByTestId('lot-blank'));
  return screen.getByRole('listbox', { name: 'Lots on hand' });
};

const option = (name: string): HTMLElement => screen.getByRole('option', { name: new RegExp(`^Lot ${name}`) });

describe('VaccineLotBlank', () => {
  it('lists the lot that expires first on top and expired lots last, whatever their funding source', async () => {
    const { user } = renderBlank();

    const list = await open(user);

    const lotNumbers = within(list)
      .getAllByRole('option')
      .map((row) => ['A1', 'B2', 'X9'].find((lotNumber) => row.textContent?.startsWith(`Lot ${lotNumber}`)));
    expect(lotNumbers).toEqual(['A1', 'B2', 'X9']);
  });

  it('shows each lot with its funding source, doses on hand, expiration date and manufacturer, and marks expired ones', async () => {
    const { user } = renderBlank();
    await open(user);

    expect(option('B2')).toHaveTextContent('Lot B2VFC5 doses · exp 06/30/2099 · GlaxoSmithKline Biologicals');
    expect(option('X9')).toHaveTextContent('Lot X9PrivateExpired1 dose · exp 01/31/2020 · GlaxoSmithKline Biologicals');
    expect(within(option('A1')).queryByText('Expired')).not.toBeInTheDocument();
  });

  it('marks the lot the form holds', async () => {
    const { user } = renderBlank({ value: 'B2', isPicked: (candidate) => candidate.id === LATER.id });
    await open(user);

    expect(option('B2')).toHaveAttribute('aria-selected', 'true');
    expect(option('A1')).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByTestId('lot-blank')).toHaveTextContent('B2');
  });

  it('picks a lot that has not expired and closes', async () => {
    const { user, onPick } = renderBlank();
    await open(user);

    await user.click(option('A1'));

    expect(onPick).toHaveBeenCalledWith(SOONER);
    expect(screen.queryByRole('listbox', { name: 'Lots on hand' })).not.toBeInTheDocument();
  });

  it('asks before an expired lot is used, and uses it once confirmed', async () => {
    const { user, onPick } = renderBlank();
    await open(user);

    await user.click(option('X9'));

    expect(screen.queryByRole('listbox', { name: 'Lots on hand' })).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Use an expired lot?' });
    expect(dialog).toHaveTextContent('Lot X9 expired on 01/31/2020.');
    expect(onPick).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Use This Lot' }));

    expect(onPick).toHaveBeenCalledWith(EXPIRED);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Use an expired lot?' })).not.toBeInTheDocument());
  });

  it('uses nothing when another lot is wanted instead of the expired one', async () => {
    const { user, onPick } = renderBlank();
    await open(user);
    await user.click(option('X9'));

    await user.click(screen.getByRole('button', { name: 'Pick Another Lot' }));

    expect(onPick).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Use an expired lot?' })).not.toBeInTheDocument());
  });

  it('takes a lot that is not listed as it is typed, without the spaces around it, and closes on Enter', async () => {
    const { user, onType, onPick } = renderBlank();
    await open(user);
    const typed = screen.getByRole('textbox', { name: "Or type a lot that isn't listed" });

    await user.type(typed, ' T-9 ');

    expect(onType).toHaveBeenLastCalledWith('T-9');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('listbox', { name: 'Lots on hand' })).not.toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('starts the typed lot with the lot the form holds, unless that lot was picked from the list', async () => {
    const { user } = renderBlank({ value: 'T-9' });
    await open(user);
    expect(screen.getByRole('textbox', { name: "Or type a lot that isn't listed" })).toHaveValue('T-9');
  });

  it('starts the typed lot empty when the form holds a lot picked from the list', async () => {
    const { user } = renderBlank({ value: 'A1', isPicked: (candidate) => candidate.id === SOONER.id });
    await open(user);
    expect(screen.getByRole('textbox', { name: "Or type a lot that isn't listed" })).toHaveValue('');
  });
});
