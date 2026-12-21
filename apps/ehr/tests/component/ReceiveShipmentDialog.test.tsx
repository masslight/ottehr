import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { Medication } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  InHouseMedicationInventory,
  LookupNdcResponse,
  ReceiveMedicationShipmentInput,
  ReceiveMedicationShipmentResponse,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { NDC_FORMAT_ERROR_MESSAGE } from 'utils/lib/types/data/billing/billing.constants';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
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

const medication: Medication & { id: string } = { resourceType: 'Medication', id: 'med-1' };
const inventory: InHouseMedicationInventory = {
  countedAs: 'vial',
  eachContains: { amount: 4, unit: 'mg' },
  use: 'single-use',
  reorderLevels: [],
};

describe('Receive Shipment dialog', () => {
  it('sends the lot the expiration conflict showed when staff correct it', async () => {
    vi.mocked(lookupNdc).mockResolvedValue({ status: 'unavailable' });
    vi.mocked(receiveMedicationShipment)
      .mockResolvedValueOnce({
        expirationConflict: { lotId: 'lot-shown', expirationDate: '2027-03-31', onHand: 25, unit: 'vial' },
      })
      .mockResolvedValueOnce({} as never);
    const user = userEvent.setup();
    render(
      <ReceiveShipmentDialog
        open
        onClose={vi.fn()}
        medication={medication}
        inventory={inventory}
        locations={[{ id: 'loc-a', name: 'Main Street' }]}
      />
    );

    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '72572-0160-25');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'A123');
    await user.click(screen.getByLabelText(/Expiration Date/));
    await user.keyboard('01012028');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
    await screen.findByText(/lookup unavailable/);
    await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
    await user.click(await screen.findByRole('button', { name: /Correct the Existing Lot/ }));

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(2));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[1][1]).toMatchObject({
      lotNumber: 'A123',
      expirationDate: '2028-01-01',
      expirationConflict: 'correct-existing',
      lotId: 'lot-shown',
    });
  });

  it.each([
    [25, '25 vials'],
    [0, '0 vials'],
    [-2, '-2 vials'],
  ])('describes the expiration conflict the same way for a lot with a balance of %i', async (onHand, balance) => {
    vi.mocked(lookupNdc).mockReset().mockResolvedValue({ status: 'unavailable' });
    vi.mocked(receiveMedicationShipment)
      .mockReset()
      .mockResolvedValue({
        expirationConflict: { lotId: 'lot-shown', expirationDate: '2027-03-31', onHand, unit: 'vial' },
      });
    const user = userEvent.setup();
    render(
      <ReceiveShipmentDialog
        open
        onClose={vi.fn()}
        medication={medication}
        inventory={inventory}
        locations={[{ id: 'loc-a', name: 'Main Street' }]}
      />
    );

    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '72572-0160-25');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'A123');
    await user.click(screen.getByLabelText(/Expiration Date/));
    await user.keyboard('01012028');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
    await screen.findByText(/lookup unavailable/);
    await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

    expect(
      await screen.findByText(
        `Lot A123 already exists at Main Street with expiration 03/31/2027. Current balance: ${balance}.`
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Creates a new lot with the new expiration date. The existing lot and its stock history remain unchanged.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Updates the existing lot's expiration date and adds the received quantity to it. The correction is recorded in stock history."
      )
    ).toBeInTheDocument();
  });

  describe('while the NDC lookup is pending', () => {
    let resolveLookup: (result: LookupNdcResponse) => void;
    const onClose = vi.fn();

    beforeEach(() => {
      vi.mocked(lookupNdc)
        .mockReset()
        .mockReturnValue(new Promise((resolve) => (resolveLookup = resolve)));
      vi.mocked(receiveMedicationShipment)
        .mockReset()
        .mockResolvedValue({} as never);
      onClose.mockReset();
      render(
        <ReceiveShipmentDialog
          open
          onClose={onClose}
          medication={medication}
          inventory={inventory}
          locations={[{ id: 'loc-a', name: 'Main Street' }]}
        />
      );
    });

    const fillEverythingButNdc = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'A123');
      await user.click(screen.getByLabelText(/Expiration Date/));
      await user.keyboard('01012028');
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
    };

    it('does not receive during the debounce, before the lookup has started', async () => {
      const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
      await fillEverythingButNdc(user);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '0409-4888-02');
      expect(lookupNdc).not.toHaveBeenCalled();
      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

      expect(receiveMedicationShipment).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('does not receive on Enter in the NDC field before the lookup answers', async () => {
      const user = userEvent.setup();
      await fillEverythingButNdc(user);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '0409-4888-02{Enter}');

      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });

    it('does not receive while the lookup request is in flight, and asks once it returns a mismatch', async () => {
      const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
      await fillEverythingButNdc(user);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '0409-4888-02');
      await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
      expect(receiveMedicationShipment).not.toHaveBeenCalled();

      resolveLookup({
        status: 'mismatch',
        product: { packageNdc: '0409-4888-02', name: 'Sodium Bicarbonate', rxcuis: [] },
      });
      await screen.findByText(/is Sodium Bicarbonate/);
      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

      expect(await screen.findByText('Receive under a different medication?')).toBeInTheDocument();
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });

    it.each(['unavailable', 'not-found'] as const)('receives once the lookup comes back %s', async (status) => {
      const user = userEvent.setup();
      await fillEverythingButNdc(user);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '0409-4888-02');
      await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
      resolveLookup({ status });
      await waitFor(() => expect(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton)).toBeEnabled());
      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      expect(onClose).toHaveBeenCalled();
    });

    it.each(['match', 'not-found'] as const)(
      'does not receive an ambiguous NDC the lookup reports as %s until it is corrected',
      async (status) => {
        const user = userEvent.setup();
        await fillEverythingButNdc(user);
        const ndcField = screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField);
        const receiveButton = screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton);
        await user.type(ndcField, '7257216025');
        await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
        resolveLookup({ status });
        await waitFor(() => expect(receiveButton).toBeEnabled());
        await user.click(receiveButton);

        expect(await screen.findByText(NDC_FORMAT_ERROR_MESSAGE)).toBeInTheDocument();
        expect(receiveMedicationShipment).not.toHaveBeenCalled();

        await user.clear(ndcField);
        expect(await screen.findByText('Enter the NDC from the box')).toBeInTheDocument();
        await user.type(ndcField, '72572-0160-25');
        expect(screen.queryByText(NDC_FORMAT_ERROR_MESSAGE)).not.toBeInTheDocument();
        await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(receiveButton).toBeEnabled());
        await user.click(receiveButton);

        await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
        expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ ndc: '72572-0160-25' });
      }
    );

    it.each(['72572016025', '0409-4888-02', '72572-160-25', '12345-6789-1'])(
      'receives the NDC %s as it was entered',
      async (ndc) => {
        const user = userEvent.setup();
        await fillEverythingButNdc(user);
        await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), ndc);
        await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
        resolveLookup({ status: 'unavailable' });
        await waitFor(() => expect(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton)).toBeEnabled());
        await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

        await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
        expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ ndc });
      }
    );
  });

  it('receives a medication lot dated in the past without asking, and sends no funding source', async () => {
    vi.mocked(lookupNdc).mockReset().mockResolvedValue({ status: 'unavailable' });
    vi.mocked(receiveMedicationShipment)
      .mockReset()
      .mockResolvedValue({} as never);
    const user = userEvent.setup();
    render(
      <ReceiveShipmentDialog
        open
        onClose={vi.fn()}
        medication={medication}
        inventory={inventory}
        locations={[{ id: 'loc-a', name: 'Main Street' }]}
      />
    );
    expect(screen.queryByRole('combobox', { name: /Funding source/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Manufacturer/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /Manufacturer/ }), 'Fresenius Kabi');

    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '72572-0160-25');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'A123');
    await user.click(screen.getByLabelText(/Expiration Date/));
    await user.keyboard('01012020');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
    await screen.findByText(/lookup unavailable/);
    await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Receive an expired lot?')).not.toBeInTheDocument();
    const sent = vi.mocked(receiveMedicationShipment).mock.calls[0][1];
    expect(sent).toMatchObject({
      medicationId: 'med-1',
      expirationDate: '2020-01-01',
      manufacturer: 'Fresenius Kabi',
    });
    expect(sent).not.toHaveProperty('fundingSource');
    expect(sent).not.toHaveProperty('mvx');
  });

  describe('a medication shipment', () => {
    const CONFLICT: ReceiveMedicationShipmentResponse = {
      expirationConflict: { lotId: 'lot-shown', expirationDate: '2027-03-31', onHand: 25, unit: 'vial' },
    };
    const onClose = vi.fn();

    const ndcField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField);
    const lotNumberField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField);
    const quantityField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField);
    const expirationField = (): HTMLElement => screen.getByLabelText(/Expiration Date/);
    const manufacturerField = (): HTMLElement => screen.getByLabelText('Manufacturer');
    const vendorField = (): HTMLElement => screen.getByLabelText('Vendor (optional)');
    const locationSelect = (): HTMLElement => screen.getByRole('combobox', { name: /Location/, hidden: true });
    const receiveButton = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton);
    const correctButton = (): Promise<HTMLElement> => screen.findByRole('button', { name: /Correct the Existing Lot/ });

    const receive = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      render(
        <ReceiveShipmentDialog
          open
          onClose={onClose}
          medication={medication}
          inventory={inventory}
          locations={[
            { id: 'loc-a', name: 'Main Street' },
            { id: 'loc-b', name: 'Elm Street' },
          ]}
        />
      );
      await user.type(ndcField(), '72572-0160-25');
      await user.type(manufacturerField(), 'Fresenius Kabi');
      await user.type(lotNumberField(), 'A123');
      await user.click(expirationField());
      await user.keyboard('01012028');
      await user.type(quantityField(), '10');
      await screen.findByText(/lookup unavailable/);
      await user.click(receiveButton());
      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    };

    beforeEach(() => {
      vi.mocked(lookupNdc).mockReset().mockResolvedValue({ status: 'unavailable' });
      vi.mocked(receiveMedicationShipment)
        .mockReset()
        .mockResolvedValue({} as never);
      onClose.mockReset();
    });

    it('locks the shipment and Receive while it is being received, and receives it once', async () => {
      let answer: (response: ReceiveMedicationShipmentResponse) => void = () => undefined;
      vi.mocked(receiveMedicationShipment).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
      await receive(user);

      for (const field of [
        ndcField(),
        manufacturerField(),
        lotNumberField(),
        expirationField(),
        quantityField(),
        vendorField(),
      ]) {
        expect(field).toBeDisabled();
      }
      expect(locationSelect()).toHaveAttribute('aria-disabled', 'true');
      await user.type(lotNumberField(), '4');
      await user.click(receiveButton());
      fireEvent.submit(screen.getByTestId(dataTestIds.receiveShipmentDialog.dialog).querySelector('form')!);

      expect(lotNumberField()).toHaveValue('A123');
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
      await act(async () => answer({} as never));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
    });

    it.each<[string, () => void, Partial<ReceiveMedicationShipmentInput>]>([
      ['NDC', () => fireEvent.change(ndcField(), { target: { value: '0409-1966-25' } }), { ndc: '0409-1966-25' }],
      ['lot number', () => fireEvent.change(lotNumberField(), { target: { value: 'A124' } }), { lotNumber: 'A124' }],
      [
        'expiration date',
        () => fireEvent.change(expirationField(), { target: { value: '01/02/2028' } }),
        { expirationDate: '2028-01-02' },
      ],
      ['quantity', () => fireEvent.change(quantityField(), { target: { value: '11' } }), { quantity: 11 }],
      [
        'location',
        () => fireEvent.change(locationSelect().parentElement!.querySelector('input')!, { target: { value: 'loc-b' } }),
        { locationId: 'loc-b' },
      ],
      [
        'manufacturer',
        () => fireEvent.change(manufacturerField(), { target: { value: 'Hospira' } }),
        { manufacturer: 'Hospira' },
      ],
      ['vendor', () => fireEvent.change(vendorField(), { target: { value: 'McKesson' } }), { vendor: 'McKesson' }],
    ])(
      'withdraws the expiration conflict when the %s changes, and never sends the lot it showed',
      async (_field, change, changed) => {
        vi.mocked(receiveMedicationShipment).mockResolvedValueOnce(CONFLICT);
        const user = userEvent.setup();
        await receive(user);
        const correct = await correctButton();

        change();
        fireEvent.click(correct);

        expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument());
        await waitFor(() => expect(receiveButton()).toBeEnabled());
        await user.click(receiveButton());
        await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(2));
        const sent = vi.mocked(receiveMedicationShipment).mock.calls[1][1];
        expect(sent).toMatchObject(changed);
        expect(sent.lotId).toBeUndefined();
        expect(sent.expirationConflict).toBeUndefined();
      }
    );

    it('keeps the expiration conflict withdrawn once the shipment is changed back, and corrects the lot answered again', async () => {
      vi.mocked(receiveMedicationShipment)
        .mockResolvedValueOnce(CONFLICT)
        .mockResolvedValueOnce({
          expirationConflict: { lotId: 'lot-answered-again', expirationDate: '2027-03-31', onHand: 25, unit: 'vial' },
        });
      const user = userEvent.setup();
      await receive(user);
      await correctButton();

      fireEvent.change(lotNumberField(), { target: { value: 'A124' } });
      await waitFor(() => expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument());
      fireEvent.change(lotNumberField(), { target: { value: 'A123' } });

      expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument();
      await user.click(receiveButton());
      await user.click(await correctButton());
      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(3));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[2][1]).toMatchObject({
        lotNumber: 'A123',
        expirationConflict: 'correct-existing',
        lotId: 'lot-answered-again',
      });
    });
  });

  describe('for a vaccine', () => {
    const vaccine: Medication & { id: string } = {
      resourceType: 'Medication',
      id: 'vaccine-1',
      identifier: [
        { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
        { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'MMR' },
      ],
      code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '03' }] },
    };
    const onClose = vi.fn();

    const fundingSource = (): HTMLElement => screen.getByRole('combobox', { name: /Funding source/ });

    const chooseFundingSource = async (user: ReturnType<typeof userEvent.setup>, label: string): Promise<void> => {
      await user.click(fundingSource());
      await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: label }));
    };

    const manufacturer = (): HTMLElement => screen.getByRole('combobox', { name: /Manufacturer/ });

    const chooseManufacturer = async (user: ReturnType<typeof userEvent.setup>, label: string): Promise<void> => {
      await user.click(manufacturer());
      await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: label }));
    };

    const fillLot = async (
      user: ReturnType<typeof userEvent.setup>,
      expiration = '01012028',
      manufacturerName: string | null = 'Merck and Co., Inc.'
    ): Promise<void> => {
      if (manufacturerName) await chooseManufacturer(user, manufacturerName);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField), '00006-4681-00');
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'Y0112');
      await user.click(screen.getByLabelText(/Expiration Date/));
      await user.keyboard(expiration);
      await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
      await screen.findByText('CDC NDC crosswalk lookup unavailable. Check the box before saving.');
    };

    beforeEach(() => {
      vi.mocked(lookupNdc).mockReset().mockResolvedValue({ status: 'unavailable' });
      vi.mocked(receiveMedicationShipment)
        .mockReset()
        .mockResolvedValue({} as never);
      onClose.mockReset();
      render(
        <ReceiveShipmentDialog
          open
          onClose={onClose}
          medication={vaccine}
          inventory={VACCINE_DEFAULT_INVENTORY}
          locations={[{ id: 'loc-a', name: 'Main Street' }]}
        />
      );
    });

    it('counts in doses and asks for the funding source, with none chosen to begin with', async () => {
      const user = userEvent.setup();
      expect(screen.getByText('MMR · counted in doses')).toBeInTheDocument();
      expect(screen.getByTestId(dataTestIds.receiveShipmentDialog.fundingSourceSelect)).toContainElement(
        fundingSource()
      );
      expect(fundingSource()).toHaveTextContent(/^\W*$/);

      await user.click(fundingSource());

      expect(
        within(screen.getByRole('listbox'))
          .getAllByRole('option')
          .map((option) => option.textContent)
      ).toEqual(['VFC', 'Private', 'State program']);
    });

    it('does not receive until a funding source is chosen, then sends the one chosen', async () => {
      const user = userEvent.setup();
      await fillLot(user);

      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      await chooseFundingSource(user, 'State program');
      await user.click(screen.getByRole('button', { name: 'Receive 10 Doses' }));

      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
        medicationId: 'vaccine-1',
        locationId: 'loc-a',
        lotNumber: 'Y0112',
        expirationDate: '2028-01-01',
        quantity: 10,
        ndc: '00006-4681-00',
        mvx: 'MSD',
        fundingSource: 'state',
      });
      expect(onClose).toHaveBeenCalled();
    });

    it('names a single dose in the singular on the button and in the confirmation', async () => {
      const user = userEvent.setup();
      await fillLot(user);
      await chooseFundingSource(user, 'VFC');
      const quantity = screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField);
      await user.clear(quantity);
      await user.type(quantity, '1');

      await user.click(screen.getByRole('button', { name: 'Receive 1 Dose' }));

      await waitFor(() =>
        expect(enqueueSnackbar).toHaveBeenCalledWith('Received 1 dose of MMR at Main Street', { variant: 'success' })
      );
    });

    it('warns, beside the usual confirmation, that the lot kept the manufacturer it is recorded under', async () => {
      vi.mocked(receiveMedicationShipment).mockResolvedValue({
        manufacturerMismatch: {
          lotManufacturer: { mvx: 'PMC', name: 'Sanofi Pasteur' },
          shipmentManufacturer: { mvx: 'MSD', name: 'Merck and Co., Inc.' },
        },
      } as never);
      const user = userEvent.setup();
      await fillLot(user);
      await chooseFundingSource(user, 'VFC');

      await user.click(screen.getByRole('button', { name: 'Receive 10 Doses' }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(enqueueSnackbar).toHaveBeenCalledWith('Received 10 doses of MMR at Main Street', { variant: 'success' });
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        'Quantity successfully received. The manufacturer was not changed: lot Y0112 is already recorded as Sanofi Pasteur, while Merck and Co., Inc. was selected for this shipment. The existing manufacturer remains assigned to the lot.',
        { variant: 'warning', autoHideDuration: 12000 }
      );
    });

    it('offers the manufacturers list for the manufacturer, with none picked to begin with', async () => {
      const user = userEvent.setup();
      expect(screen.getByTestId(dataTestIds.receiveShipmentDialog.manufacturerSelect)).toContainElement(manufacturer());
      expect(manufacturer()).toHaveTextContent(/^\W*$/);
      expect(screen.queryByRole('textbox', { name: /Manufacturer/ })).not.toBeInTheDocument();

      await user.click(manufacturer());

      expect(
        within(screen.getByRole('listbox'))
          .getAllByRole('option')
          .map((option) => option.textContent)
      ).toEqual(MVX_MANUFACTURERS.map((listed) => listed.name));
    });

    it('does not receive until a manufacturer is picked, then sends its MVX code and no typed name', async () => {
      const user = userEvent.setup();
      await fillLot(user, '01012028', null);
      await chooseFundingSource(user, 'Private');

      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      await chooseManufacturer(user, 'Sanofi Pasteur');
      await user.click(screen.getByRole('button', { name: 'Receive 10 Doses' }));

      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      const sent = vi.mocked(receiveMedicationShipment).mock.calls[0][1];
      expect(sent).toMatchObject({ mvx: 'PMC', fundingSource: 'private' });
      expect(sent).not.toHaveProperty('manufacturer');
      expect(onClose).toHaveBeenCalled();
    });

    it('looks the NDC up for the vaccine in the CDC NDC crosswalk, and receives when the lookup is unavailable', async () => {
      const user = userEvent.setup();
      await fillLot(user);
      await chooseFundingSource(user, 'VFC');

      expect(lookupNdc).toHaveBeenCalledTimes(1);
      expect(vi.mocked(lookupNdc).mock.calls[0][1]).toEqual({ ndc: '00006-4681-00', medicationId: 'vaccine-1' });
      expect(screen.queryByText(/FDA NDC directory/)).not.toBeInTheDocument();
      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
        mvx: 'MSD',
        fundingSource: 'vfc',
      });
    });

    it('asks before receiving a lot whose expiration date has passed, and never blocks', async () => {
      const user = userEvent.setup();
      await fillLot(user, '01012020');
      await chooseFundingSource(user, 'Private');

      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
      expect(await screen.findByText('Receive an expired lot?')).toBeInTheDocument();
      expect(screen.getByText('This lot expired on 01/01/2020.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Change Date' }));
      expect(receiveMedicationShipment).not.toHaveBeenCalled();

      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));
      await user.click(await screen.findByTestId(dataTestIds.dialog.proceedButton));
      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
        expirationDate: '2020-01-01',
        fundingSource: 'private',
      });
    });

    it('does not ask about an expired lot before the funding source is chosen', async () => {
      const user = userEvent.setup();
      await fillLot(user, '01012020');

      await user.click(screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton));

      expect(screen.queryByText('Receive an expired lot?')).not.toBeInTheDocument();
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });
  });
});
