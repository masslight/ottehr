import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { Medication } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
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
import { compareNdcVaccine, identifyNdcVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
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

type User = ReturnType<typeof userEvent.setup>;
type CatalogVaccine = Medication & { id: string };

const catalogVaccine = (id: string, name: string, cvx: string): CatalogVaccine => ({
  resourceType: 'Medication',
  id,
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: name },
  ],
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: cvx }] },
});

const MMR = catalogVaccine('vaccine-mmr', 'MMR', '03');
const TDAP = catalogVaccine('vaccine-tdap', 'Tdap', '115');
const ADENOVIRUS = catalogVaccine('vaccine-adenovirus', 'Adenovirus types 4 and 7', '143');

const MMR_NDC = '00006-4681-00';
const MMR_MATCH: LookupNdcResponse = {
  status: 'match',
  comparedBy: 'cvx',
  vaccine: { displayNdc: MMR_NDC, saleNdcs: [MMR_NDC], name: 'M-M-R II', cvxCodes: ['03'], mvx: 'MSD' },
};
const MMR_MISMATCH: LookupNdcResponse = { ...MMR_MATCH, status: 'mismatch' };
const ADENOVIRUS_MATCH: LookupNdcResponse = {
  status: 'match',
  comparedBy: 'cvx',
  vaccine: {
    displayNdc: '51285-0138-50',
    saleNdcs: ['51285-0138-50'],
    name: 'Adenovirus Type 4 and Type 7 Vaccine, Live',
    cvxCodes: ['143'],
  },
};
const answerFor = (ndc: string, cvx: string): LookupNdcResponse => {
  const vaccine = identifyNdcVaccine(ndc)!;
  return { status: compareNdcVaccine(vaccine, cvx)!, comparedBy: 'cvx', vaccine };
};

const MISMATCH_PANEL = 'NDC 00006-4681-00 is MMR, not Tdap. Check the box before saving.';
const CONFIRM_TITLE = 'Receive under a different vaccine?';
const CONFIRM_TEXT = 'The CDC NDC crosswalk says NDC 00006-4681-00 is MMR, not Tdap.';

const ENGERIX_B_NDC = '58160-0821-11';
const HEP_B_ADULT = catalogVaccine('vaccine-hep-b-adult', 'Hep B, adult', '43');
const HEP_B_DIALYSIS = catalogVaccine('vaccine-hep-b-dialysis', 'Hep B, dialysis', '44');

const renderDialog = (
  medication: CatalogVaccine
): { onClose: () => void; switchTo: (next: CatalogVaccine) => void } => {
  const onClose = vi.fn();
  const dialog = (vaccine: CatalogVaccine): JSX.Element => (
    <ReceiveShipmentDialog
      open
      onClose={onClose}
      medication={vaccine}
      inventory={VACCINE_DEFAULT_INVENTORY}
      locations={[
        { id: 'loc-a', name: 'Main Street' },
        { id: 'loc-b', name: 'Elm Street' },
      ]}
    />
  );
  const { rerender } = render(dialog(medication));
  return { onClose, switchTo: (next) => rerender(dialog(next)) };
};

const manufacturer = (): HTMLElement => screen.getByRole('combobox', { name: /Manufacturer/ });
const ndcField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField);
const lotNumberField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField);
const quantityField = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField);
const expirationField = (): HTMLElement => screen.getByLabelText(/Expiration Date/);
const vendorField = (): HTMLElement => screen.getByLabelText('Vendor (optional)');
const receiveButton = (): HTMLElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.receiveButton);
const selectCombobox = (select: RegExp): HTMLElement => screen.getByRole('combobox', { name: select, hidden: true });
const selectNatively = (select: RegExp, value: string): void => {
  fireEvent.change(selectCombobox(select).parentElement!.querySelector('input')!, { target: { value } });
};

const CONFLICT: ReceiveMedicationShipmentResponse = {
  expirationConflict: { lotId: 'lot-1', expirationDate: '2027-03-31', onHand: 5, unit: 'dose' },
};
const deferredReceipt = (): ((response: ReceiveMedicationShipmentResponse) => Promise<void>) => {
  let answer: (response: ReceiveMedicationShipmentResponse) => void = () => undefined;
  vi.mocked(receiveMedicationShipment).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  return (response) => act(async () => answer(response));
};

const SHIPMENT_CHANGES: [string, () => void, Partial<ReceiveMedicationShipmentInput>][] = [
  ['lot number', () => fireEvent.change(lotNumberField(), { target: { value: 'Y0113' } }), { lotNumber: 'Y0113' }],
  [
    'expiration date',
    () => fireEvent.change(expirationField(), { target: { value: '01/02/2028' } }),
    { expirationDate: '2028-01-02' },
  ],
  ['quantity', () => fireEvent.change(quantityField(), { target: { value: '11' } }), { quantity: 11 }],
  ['location', () => selectNatively(/Location/, 'loc-b'), { locationId: 'loc-b' }],
  ['manufacturer', () => selectNatively(/Manufacturer/, 'MSD'), { mvx: 'MSD' }],
  ['funding source', () => selectNatively(/Funding source/, 'private'), { fundingSource: 'private' }],
  ['vendor', () => fireEvent.change(vendorField(), { target: { value: 'McKesson' } }), { vendor: 'McKesson' }],
];

const choose = async (user: User, select: RegExp, option: string): Promise<void> => {
  await user.click(screen.getByRole('combobox', { name: select }));
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }));
};

const fillAllButNdc = async (user: User, expiration = '01012028'): Promise<void> => {
  await user.type(lotNumberField(), 'Y0112');
  await user.click(screen.getByLabelText(/Expiration Date/));
  await user.keyboard(expiration);
  await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
  await choose(user, /Funding source/, 'VFC');
};

const deferredLookups = (): ((call: number, result: LookupNdcResponse) => void) => {
  const pending: ((result: LookupNdcResponse) => void)[] = [];
  vi.mocked(lookupNdc).mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  return (call, result) => pending[call](result);
};

describe('Receive Shipment dialog: looking a vaccine package NDC up', () => {
  beforeEach(() => {
    vi.mocked(lookupNdc).mockReset();
    vi.mocked(receiveMedicationShipment)
      .mockReset()
      .mockResolvedValue({} as never);
  });

  it('shows the package and its manufacturer, says it is this vaccine, and picks that manufacturer', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MATCH);
    const user = userEvent.setup();
    const { onClose } = renderDialog(MMR);

    await user.type(ndcField(), MMR_NDC);

    expect(await screen.findByText('Matches this vaccine')).toBeInTheDocument();
    expect(screen.getByText('CDC NDC crosswalk')).toBeInTheDocument();
    expect(screen.getByText('M-M-R II · Merck and Co., Inc.')).toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent('Merck and Co., Inc.');
    expect(vi.mocked(lookupNdc).mock.calls[0][1]).toEqual({ ndc: MMR_NDC, medicationId: 'vaccine-mmr' });

    await fillAllButNdc(user);
    await user.click(receiveButton());

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
      medicationId: 'vaccine-mmr',
      ndc: MMR_NDC,
      mvx: 'MSD',
    });
    expect(screen.queryByText(CONFIRM_TITLE)).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('picks no manufacturer for a package whose manufacturer cannot be picked, and receives once staff pick one', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(ADENOVIRUS_MATCH);
    const user = userEvent.setup();
    renderDialog(ADENOVIRUS);

    await user.type(ndcField(), '51285-0138-50');

    expect(await screen.findByText('Matches this vaccine')).toBeInTheDocument();
    expect(screen.getByText('Adenovirus Type 4 and Type 7 Vaccine, Live')).toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent(/^\W*$/);

    await fillAllButNdc(user);
    await user.click(receiveButton());
    expect(receiveMedicationShipment).not.toHaveBeenCalled();

    await choose(user, /Manufacturer/, 'TEVA Pharmaceuticals USA');
    await user.click(receiveButton());
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ mvx: 'TVA' });
  });

  it('shows a package of another vaccine and keeps the manufacturer picked', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');

    await user.type(ndcField(), MMR_NDC);

    expect(await screen.findByText(MISMATCH_PANEL)).toBeInTheDocument();
    expect(screen.getByText('M-M-R II · Merck and Co., Inc.')).toBeInTheDocument();
    expect(screen.queryByText(/Matches this/)).not.toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    expect(screen.getByText('Tdap · counted in doses')).toBeInTheDocument();
  });

  it('asks before receiving a package of another vaccine, and receives the vaccine and manufacturer picked once confirmed', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
    const user = userEvent.setup();
    const { onClose } = renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await user.type(ndcField(), MMR_NDC);
    await fillAllButNdc(user);
    await screen.findByText(MISMATCH_PANEL);

    await user.click(receiveButton());
    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(screen.getByText(CONFIRM_TEXT)).toBeInTheDocument();
    await user.click(
      within(screen.getByRole('dialog', { name: CONFIRM_TITLE })).getByRole('button', { name: 'Cancel' })
    );
    await waitFor(() => expect(screen.queryByText(CONFIRM_TITLE)).not.toBeInTheDocument());
    expect(receiveMedicationShipment).not.toHaveBeenCalled();

    await user.click(receiveButton());
    await user.click(await screen.findByTestId(dataTestIds.dialog.proceedButton));

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
      medicationId: 'vaccine-tdap',
      ndc: MMR_NDC,
      mvx: 'PMC',
      fundingSource: 'vfc',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('asks before receiving a package of another vaccine on Enter too', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await user.type(ndcField(), MMR_NDC);
    await fillAllButNdc(user);
    await screen.findByText(MISMATCH_PANEL);

    await user.type(lotNumberField(), '{Enter}');

    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();
  });

  it('asks again once the NDC has changed, although an earlier mismatch was confirmed', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
    vi.mocked(receiveMedicationShipment).mockResolvedValueOnce({
      expirationConflict: { lotId: 'lot-1', expirationDate: '2027-03-31', onHand: 5, unit: 'dose' },
    });
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await user.type(ndcField(), MMR_NDC);
    await fillAllButNdc(user);
    await screen.findByText(MISMATCH_PANEL);
    await user.click(receiveButton());
    await user.click(await screen.findByTestId(dataTestIds.dialog.proceedButton));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument());

    await user.clear(ndcField());
    await user.type(ndcField(), '0006-4681-00');
    await screen.findByText(MISMATCH_PANEL);
    await user.click(receiveButton());

    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
  });

  it('does not receive while the lookup of the NDC is pending, and asks once it answers with another vaccine', async () => {
    const answer = deferredLookups();
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await fillAllButNdc(user);
    await user.type(ndcField(), `${MMR_NDC}{Enter}`);
    await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
    await user.type(lotNumberField(), '{Enter}');
    expect(receiveButton()).toBeDisabled();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();

    answer(0, MMR_MISMATCH);
    await screen.findByText(MISMATCH_PANEL);
    await user.click(receiveButton());

    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();
  });

  it('ignores the answer for an NDC that has since changed', async () => {
    const answer = deferredLookups();
    const user = userEvent.setup();
    renderDialog(MMR);
    await user.type(ndcField(), MMR_NDC);
    await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
    await user.clear(ndcField());
    await user.type(ndcField(), '99999-9999-99');
    await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(2));

    answer(1, { status: 'not-found' });
    answer(0, MMR_MATCH);

    expect(
      await screen.findByText(
        'NDC 99999-9999-99 could not be identified in the CDC NDC crosswalk. Check the box before saving.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Matches this vaccine')).not.toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent(/^\W*$/);
  });

  it('ignores the answer for the vaccine shown before, and looks the NDC up again for the vaccine shown now', async () => {
    const answer = deferredLookups();
    const user = userEvent.setup();
    const { switchTo } = renderDialog(MMR);
    await user.type(ndcField(), MMR_NDC);
    await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));

    switchTo(TDAP);
    await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(2));
    expect(vi.mocked(lookupNdc).mock.calls[1][1]).toEqual({ ndc: MMR_NDC, medicationId: 'vaccine-tdap' });
    answer(0, MMR_MATCH);
    answer(1, MMR_MISMATCH);

    expect(await screen.findByText(MISMATCH_PANEL)).toBeInTheDocument();
    expect(screen.queryByText('Matches this vaccine')).not.toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent(/^\W*$/);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await fillAllButNdc(user);
    await user.click(receiveButton());
    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(receiveMedicationShipment).not.toHaveBeenCalled();
  });

  it('leaves the manufacturer alone for an NDC it cannot identify, and receives without asking', async () => {
    vi.mocked(lookupNdc).mockResolvedValue({ status: 'not-found' });
    const user = userEvent.setup();
    renderDialog(MMR);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');

    await user.type(ndcField(), '50632-001-01');

    expect(
      await screen.findByText(
        'NDC 50632-001-01 could not be identified in the CDC NDC crosswalk. Check the box before saving.'
      )
    ).toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    await fillAllButNdc(user);
    await user.click(receiveButton());
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ ndc: '50632-001-01', mvx: 'PMC' });
  });

  it('asks about a package of another vaccine and an expired lot in one confirmation', async () => {
    vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await user.type(ndcField(), MMR_NDC);
    await fillAllButNdc(user, '01012020');
    await screen.findByText(MISMATCH_PANEL);

    await user.click(receiveButton());

    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    expect(screen.getByText(`${CONFIRM_TEXT} This lot expired on 01/01/2020.`)).toBeInTheDocument();
    await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ expirationDate: '2020-01-01' });
  });

  it.each([
    ['Hep B, adult (CVX 43)', HEP_B_ADULT],
    ['Hep B, dialysis (CVX 44)', HEP_B_DIALYSIS],
  ])(
    'matches ENGERIX-B, listed under CVX 43 and 44, for %s and picks GlaxoSmithKline',
    async (_vaccine, medication) => {
      vi.mocked(lookupNdc).mockImplementation(async (_client, { ndc }) =>
        answerFor(ndc, medication === HEP_B_ADULT ? '43' : '44')
      );
      const user = userEvent.setup();
      renderDialog(medication);

      await user.type(ndcField(), ENGERIX_B_NDC);

      expect(await screen.findByText('Matches this vaccine')).toBeInTheDocument();
      expect(screen.getByText('ENGERIX-B · GlaxoSmithKline')).toBeInTheDocument();
      expect(manufacturer()).toHaveTextContent('GlaxoSmithKline');
      await fillAllButNdc(user);
      await user.click(receiveButton());
      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({ ndc: ENGERIX_B_NDC, mvx: 'SKB' });
    }
  );

  it('asks before receiving ENGERIX-B under another vaccine, naming the product, and keeps the vaccine and manufacturer', async () => {
    vi.mocked(lookupNdc).mockImplementation(async (_client, { ndc }) => answerFor(ndc, '115'));
    const user = userEvent.setup();
    renderDialog(TDAP);
    await choose(user, /Manufacturer/, 'Sanofi Pasteur');
    await user.type(ndcField(), ENGERIX_B_NDC);
    await fillAllButNdc(user);

    expect(
      await screen.findByText('NDC 58160-0821-11 is ENGERIX-B, not Tdap. Check the box before saving.')
    ).toBeInTheDocument();
    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    await user.click(receiveButton());
    expect(
      await screen.findByText('The CDC NDC crosswalk says NDC 58160-0821-11 is ENGERIX-B, not Tdap.')
    ).toBeInTheDocument();
    await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject({
      medicationId: 'vaccine-tdap',
      ndc: ENGERIX_B_NDC,
      mvx: 'PMC',
    });
  });

  it('names a use NDC in several packages by itself, not by one of its packages', async () => {
    vi.mocked(lookupNdc).mockImplementation(async (_client, { ndc }) => answerFor(ndc, '115'));
    const user = userEvent.setup();
    renderDialog(TDAP);

    await user.type(ndcField(), '00005-0100-01');

    expect(
      await screen.findByText(
        'NDC 00005-0100-01 is meningococcal B, recombinant, not Tdap. Check the box before saving.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Trumenba · Pfizer, Inc')).toBeInTheDocument();
  });

  describe('a confirmation already asked for', () => {
    const askToConfirm = async (user: User, medication = TDAP): Promise<ReturnType<typeof renderDialog>> => {
      const rendered = renderDialog(medication);
      await choose(user, /Manufacturer/, 'Sanofi Pasteur');
      await user.type(ndcField(), MMR_NDC);
      await fillAllButNdc(user);
      await screen.findByText(MISMATCH_PANEL);
      await user.click(receiveButton());
      expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
      return rendered;
    };

    it('is withdrawn when the catalog vaccine changes, and cannot receive the other vaccine', async () => {
      const answer = deferredLookups();
      const user = userEvent.setup();
      const rendered = renderDialog(TDAP);
      await choose(user, /Manufacturer/, 'Sanofi Pasteur');
      await user.type(ndcField(), MMR_NDC);
      await fillAllButNdc(user);
      await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(1));
      answer(0, MMR_MISMATCH);
      await screen.findByText(MISMATCH_PANEL);
      await user.click(receiveButton());
      const proceed = await screen.findByTestId(dataTestIds.dialog.proceedButton);

      rendered.switchTo(catalogVaccine('vaccine-dtap', 'DTaP', '20'));
      fireEvent.click(proceed);

      await waitFor(() => expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument());
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
      await waitFor(() => expect(lookupNdc).toHaveBeenCalledTimes(2));
      expect(vi.mocked(lookupNdc).mock.calls[1][1]).toEqual({ ndc: MMR_NDC, medicationId: 'vaccine-dtap' });
      answer(1, MMR_MISMATCH);
      await screen.findByText('NDC 00006-4681-00 is MMR, not DTaP. Check the box before saving.');
      await user.click(receiveButton());
      expect(
        await screen.findByText('The CDC NDC crosswalk says NDC 00006-4681-00 is MMR, not DTaP.')
      ).toBeInTheDocument();
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });

    it('is withdrawn when the NDC changes, and cannot receive the other NDC', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      const user = userEvent.setup();
      await askToConfirm(user);
      const proceed = screen.getByTestId(dataTestIds.dialog.proceedButton);

      fireEvent.change(ndcField(), { target: { value: '58160-0842-11' } });
      fireEvent.click(proceed);

      await waitFor(() => expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument());
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });

    it('continues to the expiration conflict for the same shipment without asking again', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      vi.mocked(receiveMedicationShipment).mockResolvedValueOnce({
        expirationConflict: { lotId: 'lot-1', expirationDate: '2027-03-31', onHand: 5, unit: 'dose' },
      });
      const user = userEvent.setup();
      await askToConfirm(user);
      await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));

      await user.click(await screen.findByRole('button', { name: 'Add as a Separate Lot' }));

      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(2));
      expect(vi.mocked(receiveMedicationShipment).mock.calls[1][1]).toMatchObject({
        medicationId: 'vaccine-tdap',
        ndc: MMR_NDC,
        mvx: 'PMC',
        expirationConflict: 'separate-lot',
      });
      await waitFor(() => expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument());
    });

    it('withdraws the expiration conflict when the NDC changes, and asks about the new NDC before receiving', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      vi.mocked(receiveMedicationShipment).mockResolvedValueOnce({
        expirationConflict: { lotId: 'lot-1', expirationDate: '2027-03-31', onHand: 5, unit: 'dose' },
      });
      const user = userEvent.setup();
      await askToConfirm(user);
      await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
      const separateLot = await screen.findByRole('button', { name: 'Add as a Separate Lot' });

      fireEvent.change(ndcField(), { target: { value: '0006-4681-00' } });
      fireEvent.click(separateLot);

      await waitFor(() => expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument());
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
      await screen.findByText(MISMATCH_PANEL);
      await user.click(receiveButton());
      expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
    });

    it.each(SHIPMENT_CHANGES)(
      'is withdrawn when the %s changes, and receives the changed shipment only once asked again',
      async (_field, change, changed) => {
        vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
        const user = userEvent.setup();
        await askToConfirm(user);
        const proceed = screen.getByTestId(dataTestIds.dialog.proceedButton);

        change();
        fireEvent.click(proceed);

        expect(receiveMedicationShipment).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument());
        await user.click(receiveButton());
        expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
        await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
        await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
        expect(vi.mocked(receiveMedicationShipment).mock.calls[0][1]).toMatchObject(changed);
      }
    );

    it('stays withdrawn once the shipment is changed back, and asks again before receiving', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      const user = userEvent.setup();
      await askToConfirm(user);

      fireEvent.change(lotNumberField(), { target: { value: 'Y0113' } });
      await waitFor(() => expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument());
      fireEvent.change(lotNumberField(), { target: { value: 'Y0112' } });

      expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument();
      await user.click(receiveButton());
      expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });

    it.each(SHIPMENT_CHANGES)(
      'withdraws the expiration conflict when the %s changes, and never sends the lot it showed',
      async (_field, change, changed) => {
        vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
        vi.mocked(receiveMedicationShipment).mockResolvedValueOnce(CONFLICT);
        const user = userEvent.setup();
        await askToConfirm(user);
        await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
        const correct = await screen.findByRole('button', { name: /Correct the Existing Lot/ });

        change();
        fireEvent.click(correct);

        expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument());
        await user.click(receiveButton());
        expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
        await user.click(screen.getByTestId(dataTestIds.dialog.proceedButton));
        await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(2));
        const sent = vi.mocked(receiveMedicationShipment).mock.calls[1][1];
        expect(sent).toMatchObject(changed);
        expect(sent.lotId).toBeUndefined();
        expect(sent.expirationConflict).toBeUndefined();
      }
    );

    it('locks the shipment while a confirmed shipment or a conflict choice is being received, and sends each once', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      const answerConfirmed = deferredReceipt();
      const answerChoice = deferredReceipt();
      const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
      const { onClose } = await askToConfirm(user);
      const proceed = screen.getByTestId(dataTestIds.dialog.proceedButton);

      await user.click(proceed);
      await user.click(proceed);

      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
      for (const field of [ndcField(), lotNumberField(), expirationField(), quantityField(), vendorField()]) {
        expect(field).toBeDisabled();
      }
      for (const select of [/Manufacturer/, /Location/, /Funding source/]) {
        expect(selectCombobox(select)).toHaveAttribute('aria-disabled', 'true');
      }

      await answerConfirmed(CONFLICT);
      await user.click(await screen.findByRole('button', { name: 'Add as a Separate Lot' }));
      await user.click(screen.getByRole('button', { name: /Correct the Existing Lot/ }));

      expect(receiveMedicationShipment).toHaveBeenCalledTimes(2);
      expect(vi.mocked(receiveMedicationShipment).mock.calls[1][1]).toMatchObject({
        expirationConflict: 'separate-lot',
      });
      await answerChoice({} as never);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(2);
    });

    it('is gone once the dialog is closed and opened again', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MISMATCH);
      let close: () => void = () => undefined;
      const Page = (): ReactElement => {
        const [open, setOpen] = useState(true);
        close = () => setOpen(false);
        return open ? (
          <ReceiveShipmentDialog
            open
            onClose={() => setOpen(false)}
            medication={TDAP}
            inventory={VACCINE_DEFAULT_INVENTORY}
            locations={[{ id: 'loc-a', name: 'Main Street' }]}
          />
        ) : (
          <button onClick={() => setOpen(true)}>Receive Shipment</button>
        );
      };
      const user = userEvent.setup();
      render(<Page />);
      await choose(user, /Manufacturer/, 'Sanofi Pasteur');
      await user.type(ndcField(), MMR_NDC);
      await fillAllButNdc(user);
      await screen.findByText(MISMATCH_PANEL);
      await user.click(receiveButton());
      await screen.findByText(CONFIRM_TEXT);

      act(() => close());
      await user.click(await screen.findByRole('button', { name: 'Receive Shipment' }));

      expect(ndcField()).toHaveValue('');
      expect(screen.queryByText(CONFIRM_TEXT)).not.toBeInTheDocument();
      expect(receiveMedicationShipment).not.toHaveBeenCalled();
    });
  });

  describe('a shipment being received', () => {
    const receiveMmr = async (user: User): Promise<ReturnType<typeof renderDialog>> => {
      const rendered = renderDialog(MMR);
      await user.type(ndcField(), MMR_NDC);
      await fillAllButNdc(user);
      await screen.findByText('Matches this vaccine');
      await user.click(receiveButton());
      await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
      return rendered;
    };

    it('keeps the NDC as sent, and shows the expiration conflict the server answers for it', async () => {
      vi.mocked(lookupNdc).mockResolvedValue(MMR_MATCH);
      const answer = deferredReceipt();
      const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
      await receiveMmr(user);

      await user.type(ndcField(), '1');
      await answer(CONFLICT);

      expect(ndcField()).toHaveValue(MMR_NDC);
      expect(await screen.findByText('Lot already exists')).toBeInTheDocument();
    });

    it('does not show the expiration conflict answered for a shipment whose lookup has changed since, and says nothing was received', async () => {
      vi.mocked(enqueueSnackbar).mockClear();
      vi.mocked(lookupNdc).mockResolvedValueOnce(MMR_MATCH).mockResolvedValue(MMR_MISMATCH);
      const answer = deferredReceipt();
      const user = userEvent.setup();
      const { switchTo } = await receiveMmr(user);

      switchTo(TDAP);
      await answer(CONFLICT);

      expect(screen.queryByText('Lot already exists')).not.toBeInTheDocument();
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        'Shipment not received. Lot Y0112 at Main Street has a different expiration date, and the shipment details have changed. Review the details and try again.',
        { variant: 'warning', autoHideDuration: 12000 }
      );
      await screen.findByText(MISMATCH_PANEL);
      await user.click(receiveButton());
      expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
      expect(receiveMedicationShipment).toHaveBeenCalledTimes(1);
    });
  });
});
