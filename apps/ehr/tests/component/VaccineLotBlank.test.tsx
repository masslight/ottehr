import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { VaccineFundingSource } from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { VaccineLotBlank } from '../../src/features/immunization/components/VaccineLotBlank';

const inDays = (days: number): string => DateTime.now().plus({ days }).toISODate();

const lot = (
  id: string,
  lotNumber: string,
  fundingSource: VaccineFundingSource,
  expirationDate: string
): InventoryLot => ({
  id,
  catalogMedicationId: 'cat-mmr',
  locationId: 'loc-a',
  lotNumber,
  expirationDate,
  ndc: '00006-4681-00',
  manufacturer: 'Merck and Co., Inc.',
  mvx: 'MSD',
  fundingSource,
  onHand: 12,
  unit: 'dose',
  status: 'active',
});

// Deliberately out of order: the blank lists the lot that expires first on top, whatever its funding source.
const LOTS = [
  lot('lot-v2', 'Y0113', 'vfc', inDays(300)),
  lot('lot-p', 'Y0140', 'private', inDays(60)),
  lot('lot-s', 'Y0112', 'state', inDays(200)),
];

const renderBlank = (
  lots = LOTS,
  value?: string
): { onPick: ReturnType<typeof vi.fn>; onType: ReturnType<typeof vi.fn> } => {
  const onPick = vi.fn();
  const onType = vi.fn();
  render(
    <VaccineLotBlank
      lots={lots}
      value={value}
      readOnly={false}
      need
      onPick={onPick}
      onType={onType}
      dataTestId={dataTestIds.vaccineDetailsPage.lotNumber}
    />
  );
  return { onPick, onType };
};

const openList = async (): Promise<HTMLElement> => {
  await userEvent.click(screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber));
  return screen.getByRole('listbox', { name: 'Lots on hand' });
};

describe('VaccineLotBlank', () => {
  it('lists the lots with the one that expires first on top, each with its funding source, never by eligibility', async () => {
    renderBlank();
    const options = within(await openList()).getAllByRole('option');

    expect(options.map((option) => option.textContent?.match(/Lot [A-Z]\d+/)?.[0])).toEqual([
      'Lot Y0140',
      'Lot Y0112',
      'Lot Y0113',
    ]);
    expect(within(options[0]).getByText('Private')).toBeInTheDocument();
    expect(within(options[1]).getByText('State program')).toBeInTheDocument();
    expect(within(options[2]).getByText('VFC')).toBeInTheDocument();
    expect(screen.queryByText('Matches eligibility')).not.toBeInTheDocument();
    expect(screen.queryByText('Other stock')).not.toBeInTheDocument();
  });

  it('shows the doses on hand, the expiration date and the manufacturer of each lot', async () => {
    renderBlank([lot('lot-p', 'Y0140', 'private', '2099-03-31')]);
    const [option] = within(await openList()).getAllByRole('option');

    expect(option).toHaveTextContent('12 doses · exp 03/31/2099 · Merck and Co., Inc.');
  });

  it('picking a lot hands it over at once, whatever its funding source', async () => {
    const { onPick, onType } = renderBlank();
    const list = await openList();

    fireEvent.click(within(list).getByTestId(dataTestIds.vaccineLotBlank.option('lot-v2')));

    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ lotNumber: 'Y0113', fundingSource: 'vfc' }));
    expect(onType).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks the lot the order already has', async () => {
    renderBlank(LOTS, 'Y0112');
    const list = await openList();

    expect(within(list).getByTestId(dataTestIds.vaccineLotBlank.option('lot-s'))).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(within(list).getByTestId(dataTestIds.vaccineLotBlank.option('lot-p'))).toHaveAttribute(
      'aria-selected',
      'false'
    );
  });

  it('an expired lot lists last and asks before it is used; it never blocks', async () => {
    const { onPick } = renderBlank([lot('lot-x', 'X0001', 'vfc', inDays(-10)), ...LOTS]);
    const list = await openList();
    const options = within(list).getAllByRole('option');
    expect(options.at(-1)).toHaveTextContent('Lot X0001');
    expect(within(options.at(-1)!).getByText('Expired')).toBeInTheDocument();
    expect(within(options[0]).queryByText('Expired')).not.toBeInTheDocument();

    fireEvent.click(within(list).getByTestId(dataTestIds.vaccineLotBlank.option('lot-x')));
    expect(screen.getByText('Use an expired lot?')).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Pick another lot' }));
    expect(onPick).not.toHaveBeenCalled();

    // the list is still open behind the question
    fireEvent.click(screen.getByTestId(dataTestIds.vaccineLotBlank.option('lot-x')));
    fireEvent.click(screen.getByTestId(dataTestIds.vaccineLotBlank.useExpiredLot));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ lotNumber: 'X0001' }));
  });

  it('a lot not listed can still be typed and is kept as typed', async () => {
    const { onType, onPick } = renderBlank();
    await openList();
    const typed = screen.getByTestId(dataTestIds.vaccineLotBlank.typedLot);
    fireEvent.change(typed, { target: { value: ' SAMPLE-9 ' } });
    fireEvent.keyDown(typed, { key: 'Enter' });

    expect(onType).toHaveBeenCalledWith('SAMPLE-9');
    expect(onPick).not.toHaveBeenCalled();
  });
});
