import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Medication } from 'fhir/r4b';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { dataTestIds } from 'src/constants/data-test-ids';
import { LookupNdcResponse, VACCINE_DEFAULT_INVENTORY } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReceiveShipmentDialog from '../../src/features/admin/inventory/ReceiveShipmentDialog';

vi.mock('src/api/api', () => ({ lookupNdc: vi.fn(), receiveMedicationShipment: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => {
  const clients = { oystehrZambda: {} };
  return { useApiClients: () => clients };
});
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('../../src/features/admin/inventory/inventory.queries', () => ({
  useLastReceivedLot: () => ({ data: undefined, isError: false }),
}));

const tdap: Medication & { id: string } = {
  resourceType: 'Medication',
  id: 'vaccine-1',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'Tdap' },
  ],
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '115' }] },
};

// What lookup-ndc answers for a vaccine: the CDC crosswalk's box, compared with the catalog vaccine by CVX code.
const BOOSTRIX_MATCH: LookupNdcResponse = {
  status: 'match',
  comparedBy: 'cvx',
  product: {
    packageNdc: '58160-0842-11',
    name: 'Boostrix',
    brandName: 'Boostrix',
    manufacturer: 'GlaxoSmithKline',
    rxcuis: [],
  },
  vaccine: { cvx: '115', vaccineName: 'Tdap', mvx: 'SKB' },
};
const MMR_BOX: LookupNdcResponse = {
  status: 'mismatch',
  comparedBy: 'cvx',
  product: {
    packageNdc: '00006-4681-00',
    name: 'M-M-R II',
    brandName: 'M-M-R II',
    manufacturer: 'Merck and Co., Inc.',
    rxcuis: [],
  },
  vaccine: { cvx: '03', vaccineName: 'MMR', mvx: 'MSD' },
};

const manufacturer = (): HTMLElement => screen.getByRole('combobox', { name: /Manufacturer/ });
const receiveButton = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton);

const choose = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, label: string): Promise<void> => {
  await user.click(field);
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: label }));
};

/** Everything a vaccine lot needs but its manufacturer, which the lookup is expected to pick. */
const fillLot = async (
  user: ReturnType<typeof userEvent.setup>,
  ndc: string,
  expiration = '01012028'
): Promise<void> => {
  await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), ndc);
  await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'AB123');
  await user.click(screen.getByLabelText(/Expiration Date/));
  await user.keyboard(expiration);
  await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
  await choose(user, screen.getByRole('combobox', { name: /Funding source/ }), 'Private');
};

describe('Receive Shipment dialog for a vaccine: the box NDC is looked up in the CDC crosswalk', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.mocked(lookupNdc).mockReset();
    vi.mocked(receiveMedicationShipment)
      .mockReset()
      .mockResolvedValue({} as never);
    onClose.mockReset();
    render(
      <ReceiveShipmentDialog
        open
        onClose={onClose}
        medication={tdap}
        inventory={VACCINE_DEFAULT_INVENTORY}
        locations={[{ id: 'loc-a', name: 'Main Street' }]}
      />
    );
  });

  it('shows the product and manufacturer of a matching box and picks that manufacturer in the list', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(BOOSTRIX_MATCH);
    const user = userEvent.setup();
    expect(manufacturer()).toHaveTextContent(/^\W*$/);

    await fillLot(user, '58160-842-11');

    expect(await screen.findByText('Boostrix · GlaxoSmithKline')).toBeInTheDocument();
    expect(screen.getByText('CDC NDC crosswalk')).toBeInTheDocument();
    expect(screen.getByText('Matches this vaccine')).toBeInTheDocument();
    // the name and nothing else: no MVX or CVX code is shown to staff
    expect(screen.queryByText(/MVX|SKB|CVX/)).not.toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent('GlaxoSmithKline');
    expect(vi.mocked(lookupNdc).mock.calls[0][1]).toEqual({ ndc: '58160-842-11', medicationId: 'vaccine-1' });

    await user.click(receiveButton());
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(receiveMedicationShipment).mock.calls[0][1];
    expect(sent).toMatchObject({ ndc: '58160-842-11', mvx: 'SKB', fundingSource: 'private' });
    expect(sent).not.toHaveProperty('manufacturer');
    expect(screen.queryByText(/Receive under a different vaccine/)).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('lets staff pick another manufacturer after the box filled one', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(BOOSTRIX_MATCH);
    const user = userEvent.setup();
    await fillLot(user, '58160-0842-11');
    await waitFor(() => expect(manufacturer()).toHaveTextContent('GlaxoSmithKline'));

    await choose(user, manufacturer(), 'Sanofi Pasteur');
    await user.click(receiveButton());

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ mvx: 'PMC' });
  });

  it('replaces a manufacturer picked before the NDC was typed with the one on the box', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(BOOSTRIX_MATCH);
    const user = userEvent.setup();
    await choose(user, manufacturer(), 'Sanofi Pasteur');

    await fillLot(user, '58160-0842-11');

    await waitFor(() => expect(manufacturer()).toHaveTextContent('GlaxoSmithKline'));
  });

  it('says which vaccine a box of another vaccine is, and asks staff to confirm before saving', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_BOX);
    const user = userEvent.setup();
    await fillLot(user, '00006-4681-00');

    expect(
      await screen.findByText('NDC 00006-4681-00 is MMR, not Tdap. Check the box before saving.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/Matches this vaccine/)).not.toBeInTheDocument();

    await user.click(receiveButton());
    expect(await screen.findByText('Receive under a different vaccine?')).toBeInTheDocument();
    expect(screen.getByText('The CDC NDC crosswalk says NDC 00006-4681-00 is MMR, not Tdap.')).toBeInTheDocument();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();

    await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    // the box's own manufacturer was picked: it is what the box says, whichever vaccine it is received under
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ ndc: '00006-4681-00', mvx: 'MSD' });
  });

  it('asks once about a box of another vaccine that is also expired, naming both', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_BOX);
    const user = userEvent.setup();
    await fillLot(user, '00006-4681-00', '01012020');
    await screen.findByText(/is MMR, not Tdap/);

    await user.click(receiveButton());

    expect(await screen.findByText('Receive under a different vaccine?')).toBeInTheDocument();
    expect(
      screen.getByText('The CDC NDC crosswalk says NDC 00006-4681-00 is MMR, not Tdap. This lot expired on 01/01/2020.')
    ).toBeInTheDocument();
  });

  it('does not ask about a different vaccine until every required field is filled', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_BOX);
    const user = userEvent.setup();
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '00006-4681-00');
    await screen.findByText(/is MMR, not Tdap/);

    await user.click(receiveButton());

    expect(screen.queryByText('Receive under a different vaccine?')).not.toBeInTheDocument();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();
  });

  it('says an NDC is not in the crosswalk and leaves the manufacturer for staff to pick', async () => {
    vi.mocked(lookupNdc).mockResolvedValue({ status: 'not-found' });
    const user = userEvent.setup();
    await fillLot(user, '99999-9999-99');

    expect(
      await screen.findByText('NDC 99999-9999-99 is not in the CDC NDC crosswalk. Check the box before saving.')
    ).toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent(/^\W*$/);

    // the manufacturer is still required
    await user.click(receiveButton());
    expect(receiveMedicationShipment).not.toHaveBeenCalled();
    await choose(user, manufacturer(), 'Sanofi Pasteur');
    await user.click(receiveButton());
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ mvx: 'PMC' });
  });

  it('picks no manufacturer for a box whose manufacturer is not in the manufacturers list', async () => {
    // Known gap: the crosswalk names BRR (Barr Laboratories), which CDC lists as Inactive.
    vi.mocked(lookupNdc).mockResolvedValue({
      status: 'mismatch',
      comparedBy: 'cvx',
      product: {
        packageNdc: '51285-0138-50',
        name: 'Adenovirus Type 4 and Type 7 Vaccine, Live',
        manufacturer: "Teva Women's Health, Inc.",
        rxcuis: [],
      },
      vaccine: { cvx: '143', vaccineName: 'Adenovirus types 4 and 7', mvx: 'BRR' },
    });
    const user = userEvent.setup();
    await fillLot(user, '51285-0138-50');

    await screen.findByText(/is Adenovirus types 4 and 7, not Tdap/);
    expect(manufacturer()).toHaveTextContent(/^\W*$/);
  });

  it('does not receive while the lookup is pending', async () => {
    let answer: (response: LookupNdcResponse) => void = () => undefined;
    vi.mocked(lookupNdc).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    await fillLot(user, '58160-0842-11');
    await choose(user, manufacturer(), 'GlaxoSmithKline');
    expect(await screen.findByText('Looking up NDC 58160-0842-11 in the CDC NDC crosswalk…')).toBeInTheDocument();

    expect(receiveButton()).toBeDisabled();

    answer(BOOSTRIX_MATCH);
    await waitFor(() => expect(receiveButton()).toBeEnabled());
  });
});
