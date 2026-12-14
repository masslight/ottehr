import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode, useState } from 'react';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { ImmunizationOrder } from 'utils/lib/types/data/immunization/types';
import { identifyNdcVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('utils/lib/types/data/immunization/vaccine-lookup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('utils/lib/types/data/immunization/vaccine-lookup')>();
  return { ...actual, identifyNdcVaccine: vi.fn(actual.identifyNdcVaccine) };
});

vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));

vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));

vi.mock('src/components/input/CptCodesInput', () => ({
  CptCodesInput: () => <div data-testid="cpt-codes-input" />,
}));

import { dataTestIds } from '../../src/constants/data-test-ids';
import {
  applyImmunizationQuickPick,
  draftAdministrationDetails,
  emptyImmunizationForm,
  ImmunizationFormValues,
  immunizationOrderRequest,
} from '../../src/features/immunization/components/immunizationForm';
import { ImmunizationSentences } from '../../src/features/immunization/components/ImmunizationSentences';
import { TYPED_NDC_LOOKUP_DELAY_MS } from '../../src/features/immunization/hooks/useTypedNdcLookup';

type SentencesProps = Parameters<typeof ImmunizationSentences>[0];
type User = ReturnType<typeof userEvent.setup>;

const TDAP = { id: '115', name: 'Tdap' };
const MMR = { id: '03', name: 'MMR' };
const HEP_B_ADULT = { id: '43', name: 'Hep B, adult' };
const HEP_B_DIALYSIS = { id: '44', name: 'Hep B, high-dosage, dialysis or IC' };
const BOOSTRIX_NDC = '58160-0842-11';
const ADACEL_NDC = '49281-0400-10';
const MMR_NDC = '00006-4681-00';
const ENGERIX_B_NDC = '58160-0821-11';
const MMR_WARNING = 'NDC 00006-4681-00 is MMR, not Tdap. Check the box.';

const form = (
  details: ImmunizationFormValues['details'] = { medication: TDAP },
  administrationDetails: ImmunizationFormValues['administrationDetails'] = {}
): ImmunizationFormValues => {
  const empty = emptyImmunizationForm();
  return {
    details: { ...empty.details, ...details },
    administrationDetails: { ...empty.administrationDetails, ...administrationDetails },
  };
};

interface RenderedForm {
  saved: () => ImmunizationFormValues;
  replace: (next: (values: ImmunizationFormValues) => ImmunizationFormValues) => void;
  setProps: (props: Partial<SentencesProps>) => void;
  unmount: () => void;
  onChange: ReturnType<typeof vi.fn>;
}

const renderForm = (start: ImmunizationFormValues, props: Partial<SentencesProps> = {}): RenderedForm => {
  let saved = start;
  let setValues: (next: (values: ImmunizationFormValues) => ImmunizationFormValues) => void = () => undefined;
  let setExtraProps: (next: (current: Partial<SentencesProps>) => Partial<SentencesProps>) => void = () => undefined;
  const onChange = vi.fn();
  const Harness = (): ReactNode => {
    const [values, set] = useState(start);
    const [extraProps, setExtra] = useState(props);
    saved = values;
    setValues = set;
    setExtraProps = setExtra;
    return (
      <ImmunizationSentences
        values={values}
        onChange={(next) => {
          onChange(next);
          set(next);
        }}
        quickPicks={[]}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
        {...extraProps}
      />
    );
  };
  const { unmount } = render(<Harness />);
  return {
    saved: () => saved,
    replace: (next) => act(() => setValues(next)),
    setProps: (next) => act(() => setExtraProps((current) => ({ ...current, ...next }))),
    unmount,
    onChange,
  };
};

const ndcBlank = (): HTMLInputElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode);
const warning = (): HTMLElement | null => screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch);
const manufacturerBlank = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer);
const administrationToggle = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle);
const waitMs = (ms: number): Promise<void> => act(() => vi.advanceTimersByTimeAsync(ms));
const typingPauses = (): Promise<void> => waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
const manufacturerOf = (values: ImmunizationFormValues): [string | undefined, string | undefined] => [
  values.administrationDetails.mvx,
  values.details.manufacturer,
];

const retypeNdc = (user: User, ndc: string): Promise<void> =>
  user.type(ndcBlank(), ndc, { initialSelectionStart: 0, initialSelectionEnd: ndcBlank().value.length });

const pickManufacturer = async (user: User, name: string): Promise<void> => {
  await user.click(manufacturerBlank());
  await user.click(within(screen.getByRole('listbox', { name: 'Manufacturer' })).getByRole('option', { name }));
};

const pickVaccine = async (user: User, name: string): Promise<void> => {
  await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

const savedOrder = (
  medication: { id: string; name: string },
  administrationDetails?: Partial<NonNullable<ImmunizationOrder['administrationDetails']>>
): ImmunizationOrder => ({
  id: 'order-1',
  status: 'pending',
  encounterId: 'encounter-1',
  details: {
    medication,
    dose: '0.5',
    units: 'ml',
    orderedProvider: { id: 'provider-1', name: 'Dr. Test' },
    orderedDateTime: '2026-11-09T10:00:00Z',
  },
  administrationDetails: administrationDetails && {
    lot: '',
    expDate: '',
    mvx: '',
    cvx: '',
    ndc: '',
    administeredProvider: { id: '', name: '' },
    administeredDateTime: '',
    ...administrationDetails,
  },
});

describe('ImmunizationSentences - an NDC typed in the Administration part', () => {
  let user: User;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(identifyNdcVaccine).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('fills the manufacturer of a package of the ordered vaccine', () => {
    it('once typing has paused, and not before, leaving the NDC as typed', async () => {
      const { saved } = renderForm(form());

      await user.type(ndcBlank(), '58160-842-11');
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS - 200);
      expect(manufacturerOf(saved())).toEqual(['', undefined]);

      await waitMs(200);
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
      expect(manufacturerBlank()).toHaveTextContent('GlaxoSmithKline');
      expect(saved().administrationDetails.ndc).toBe('58160-842-11');
      expect(warning()).not.toBeInTheDocument();
    });

    it('looks up only the NDC as last typed', async () => {
      const { saved } = renderForm(form());

      await user.type(ndcBlank(), MMR_NDC);
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS - 200);
      await retypeNdc(user, BOOSTRIX_NDC);
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS - 200);
      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['', undefined]);

      await waitMs(200);
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
      expect(warning()).not.toBeInTheDocument();
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);
    });

    it('replaces a manufacturer an earlier lookup filled', async () => {
      const { saved } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      await retypeNdc(user, ADACEL_NDC);
      await typingPauses();

      expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    });

    it('fills a manufacturer cleared by hand from the next NDC typed, not from the lookup already made', async () => {
      const { saved } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      await pickManufacturer(user, 'Clear');
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);
      expect(manufacturerOf(saved())).toEqual(['', '']);

      await retypeNdc(user, '58160-842-11');
      await typingPauses();
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
    });

    it('does not fill again once filled with the same manufacturer', async () => {
      const { onChange } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();
      const changes = onChange.mock.calls.length;

      await retypeNdc(user, '5816084211');
      await typingPauses();

      expect(onChange).toHaveBeenCalledTimes(changes + '5816084211'.length);
    });
  });

  describe('never replaces a manufacturer it did not fill', () => {
    it('picked by hand', async () => {
      const { saved } = renderForm(form());
      await pickManufacturer(user, 'Sanofi Pasteur');

      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    });

    it('picked by hand after the lookup filled the same one', async () => {
      const { saved } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      await pickManufacturer(user, 'GlaxoSmithKline');
      await retypeNdc(user, ADACEL_NDC);
      await typingPauses();

      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
    });

    it.each([
      ['from the list', { manufacturer: 'Sanofi Pasteur' }, { mvx: 'PMC' }, ['PMC', 'Sanofi Pasteur']],
      ['before the list', { manufacturer: 'Old Labs' }, {}, ['', 'Old Labs']],
    ])('saved with the order %s', async (_when, details, administrationDetails, expected) => {
      const { saved } = renderForm(form({ medication: TDAP, ...details }, administrationDetails));

      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      expect(manufacturerOf(saved())).toEqual(expected);
    });

    it('put in by a quick pick after the lookup filled one', async () => {
      const { saved, replace } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);

      replace((values) =>
        applyImmunizationQuickPick(
          values,
          { name: 'Adacel', ndc: BOOSTRIX_NDC, mvx: 'PMC', manufacturer: 'Sanofi Pasteur' },
          false
        )
      );
      await user.clear(ndcBlank());

      expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    });
  });

  describe('clearing the NDC', () => {
    it('clears the manufacturer the lookup filled', async () => {
      const { saved } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      await user.clear(ndcBlank());

      expect(manufacturerOf(saved())).toEqual(['', '']);
      expect(manufacturerBlank()).not.toHaveTextContent('GlaxoSmithKline');
    });

    it.each([
      ['picked by hand', true],
      ['picked by hand again after the lookup filled it', false],
    ])('keeps a manufacturer %s', async (_how, pickFirst) => {
      const { saved } = renderForm(form());
      if (pickFirst) await pickManufacturer(user, 'GlaxoSmithKline');
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();
      if (!pickFirst) await pickManufacturer(user, 'GlaxoSmithKline');

      await user.clear(ndcBlank());

      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
    });
  });

  it.each([
    ['an unknown NDC', TDAP, '99999-9999-99'],
    ['an incomplete NDC', TDAP, '58160-842'],
    ['an invalid NDC', TDAP, '58160-0842-1A'],
    ['ten bare digits that could be JYNNEOS or RabAvert, for JYNNEOS', { id: '206', name: 'Vaccinia' }, '5063200101'],
    ['ten bare digits that could be JYNNEOS or RabAvert, for RabAvert', { id: '176', name: 'Rabies' }, '5063200101'],
    ['a package whose manufacturer cannot be picked', { id: '143', name: 'Adenovirus types 4 and 7' }, '51285-0138-50'],
  ])('leaves the manufacturer alone and says nothing for %s', async (_case, medication, ndc) => {
    const { saved } = renderForm(form({ medication, manufacturer: 'Sanofi Pasteur' }, { mvx: 'PMC' }));
    const { saved: savedEmpty } = renderForm(form({ medication }));
    const [withManufacturer, empty] = screen.getAllByTestId(dataTestIds.vaccineDetailsPage.ndcCode);

    await user.type(withManufacturer, ndc);
    await user.type(empty, ndc);
    await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

    expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    expect(manufacturerOf(savedEmpty())).toEqual(['', undefined]);
    expect(screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('a package of another vaccine than the one ordered', () => {
    it.each([
      ['its sale NDC', MMR_NDC],
      ['its sale NDC in 10 digits', '0006-4681-00'],
      ['its use NDC', '0006468101'],
    ])('typed by %s, is a warning naming the package and both vaccines, and changes nothing else', async (_by, ndc) => {
      const { saved } = renderForm(form({ medication: TDAP, manufacturer: 'Sanofi Pasteur' }, { mvx: 'PMC' }));

      await user.type(ndcBlank(), ndc);
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS - 200);
      expect(warning()).not.toBeInTheDocument();
      await waitMs(200);

      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(warning()).toHaveAttribute('role', 'status');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(saved().details.medication).toEqual(TDAP);
      expect(saved().administrationDetails.ndc).toBe(ndc);
      expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    });

    it('does not fill an empty manufacturer', async () => {
      const { saved } = renderForm(form());

      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(manufacturerOf(saved())).toEqual(['', undefined]);
    });

    it('names a use NDC in several packages by itself, not by one of its packages', async () => {
      renderForm(form());

      await user.type(ndcBlank(), '00005-0100-01');
      await typingPauses();

      expect(warning()).toHaveTextContent(
        'NDC 00005-0100-01 is meningococcal B, recombinant, not Tdap. Check the box.'
      );
    });

    it('is not warned about when no vaccine with a CVX code is ordered', async () => {
      renderForm(form({ medication: { id: 'a3f1c2d4-0000-4000-8000-000000000001', name: 'MMR - Standard Admin' } }));

      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      expect(warning()).not.toBeInTheDocument();
    });

    it.each([
      ['cleared', ''],
      ['changed to a package of the ordered vaccine', BOOSTRIX_NDC],
      ['changed to an NDC it cannot identify', '99999-9999-99'],
      ['changed to ten bare digits that could be two vaccines', '5063200101'],
    ])('stops warning as soon as the NDC is changed, and stays quiet once it is %s', async (_case, next) => {
      renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(warning()).toBeInTheDocument();

      await user.type(ndcBlank(), '{Backspace}');
      expect(warning()).not.toBeInTheDocument();
      await (next ? retypeNdc(user, next) : user.clear(ndcBlank()));
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
    });
  });

  describe('ENGERIX-B, which CDC lists under both CVX 43 and 44', () => {
    it.each([
      ['Hep B, adult', HEP_B_ADULT],
      ['Hep B, high-dosage, dialysis or IC', HEP_B_DIALYSIS],
    ])('matches %s and fills GlaxoSmithKline', async (_name, medication) => {
      const { saved } = renderForm(form({ medication }));

      await user.type(ndcBlank(), ENGERIX_B_NDC);
      await typingPauses();

      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
    });

    it('is a warning naming the product for another vaccine, and fills nothing', async () => {
      const { saved } = renderForm(form());

      await user.type(ndcBlank(), ENGERIX_B_NDC);
      await typingPauses();

      expect(warning()).toHaveTextContent('NDC 58160-0821-11 is ENGERIX-B, not Tdap. Check the box.');
      expect(manufacturerOf(saved())).toEqual(['', undefined]);
    });
  });

  describe('compares the package identified with the vaccine picked at any time', () => {
    it('picked after the NDC was looked up, without looking it up again', async () => {
      const { saved } = renderForm(form({}));
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['', undefined]);

      await pickVaccine(user, 'Tdap');
      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(manufacturerOf(saved())).toEqual(['', undefined]);

      await pickVaccine(user, 'MMR');
      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['MSD', 'Merck and Co., Inc.']);
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);
    });

    it('picked while typing pauses, with the vaccine picked last', async () => {
      const { saved } = renderForm(form({}));
      await user.type(ndcBlank(), MMR_NDC);

      await pickVaccine(user, 'Tdap');
      await pickVaccine(user, 'MMR');
      await typingPauses();

      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['MSD', 'Merck and Co., Inc.']);
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);
    });

    it('changed to another vaccine and back, keeping the manufacturer filled', async () => {
      const { saved } = renderForm(form({ medication: MMR }));
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(manufacturerOf(saved())).toEqual(['MSD', 'Merck and Co., Inc.']);

      await pickVaccine(user, 'Tdap');
      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(manufacturerOf(saved())).toEqual(['MSD', 'Merck and Co., Inc.']);

      await pickVaccine(user, 'MMR');
      expect(warning()).not.toBeInTheDocument();
      await pickVaccine(user, 'Tdap');
      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);
    });

    it('changed to the package vaccine, keeping a manufacturer picked by hand', async () => {
      const { saved } = renderForm(form());
      await pickManufacturer(user, 'Sanofi Pasteur');
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      await pickVaccine(user, 'MMR');

      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['PMC', 'Sanofi Pasteur']);
    });

    it('changed to the package vaccine, keeping a manufacturer cleared by hand empty', async () => {
      const { saved } = renderForm(form({ medication: MMR }));
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      await pickManufacturer(user, 'Clear');

      await pickVaccine(user, 'Tdap');
      await pickVaccine(user, 'MMR');
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);
      expect(manufacturerOf(saved())).toEqual(['', '']);

      await retypeNdc(user, MMR_NDC);
      await typingPauses();
      expect(manufacturerOf(saved())).toEqual(['MSD', 'Merck and Co., Inc.']);
    });

    it('cleared, saying nothing and keeping the manufacturer', async () => {
      const { saved, replace } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(warning()).toBeInTheDocument();

      replace((values) => ({ ...values, details: { ...values.details, medication: undefined } }));

      expect(warning()).not.toBeInTheDocument();
      expect(saved().administrationDetails.ndc).toBe(MMR_NDC);
    });
  });

  describe('an order placed before the vaccine list, compared by the CVX code recorded with it', () => {
    const LEGACY_TDAP = { id: 'a3f1c2d4-0000-4000-8000-000000000001', name: 'Tdap (Adacel/Boostrix)' };

    it('fills the manufacturer of a package of its vaccine, and warns about a package of another', async () => {
      const { saved } = renderForm(form({ medication: LEGACY_TDAP }), {
        savedOrder: savedOrder(LEGACY_TDAP, { cvx: '115' }),
      });

      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();
      expect(manufacturerOf(saved())).toEqual(['SKB', 'GlaxoSmithKline']);
      expect(warning()).not.toBeInTheDocument();

      await retypeNdc(user, MMR_NDC);
      await typingPauses();
      expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap (Adacel/Boostrix). Check the box.');
    });

    it('compares with the vaccine picked instead, not with the recorded code', async () => {
      renderForm(form({ medication: LEGACY_TDAP }), { savedOrder: savedOrder(LEGACY_TDAP, { cvx: '115' }) });
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      await typingPauses();

      await pickVaccine(user, 'MMR');

      expect(warning()).toHaveTextContent('NDC 58160-0842-11 is Tdap, not MMR. Check the box.');
    });

    it.each([
      ['another order', savedOrder({ id: 'b4e2d3e5-0000-4000-8000-000000000002', name: 'Tdap' }, { cvx: '115' })],
      ['an order without a recorded code', savedOrder(LEGACY_TDAP)],
      ['no order', undefined],
    ])('says nothing and fills nothing with the code of %s', async (_whose, order) => {
      const { saved } = renderForm(form({ medication: LEGACY_TDAP }), { savedOrder: order });

      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      await retypeNdc(user, BOOSTRIX_NDC);
      await typingPauses();

      expect(warning()).not.toBeInTheDocument();
      expect(manufacturerOf(saved())).toEqual(['', undefined]);
    });
  });

  describe('keeps the Administration part open on the order page while it warns', () => {
    it('after the NDC was looked up', async () => {
      renderForm(form(), { collapseAdministration: true });
      await user.click(administrationToggle());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      await user.click(administrationToggle());
      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'true');
      expect(warning()).toHaveTextContent(MMR_WARNING);

      await retypeNdc(user, BOOSTRIX_NDC);
      expect(warning()).not.toBeInTheDocument();
      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'true');
      expect(ndcBlank()).toBeInTheDocument();

      await user.click(administrationToggle());
      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'false');
    });

    it('opening it when it was closed while typing paused', async () => {
      renderForm(form(), { collapseAdministration: true });
      await user.click(administrationToggle());
      await user.type(ndcBlank(), MMR_NDC);
      await user.click(administrationToggle());
      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'false');

      await typingPauses();

      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'true');
      expect(warning()).toHaveTextContent(MMR_WARNING);
    });

    it('opening it when another vaccine is picked', async () => {
      renderForm(form({ medication: MMR }), { collapseAdministration: true });
      await user.click(administrationToggle());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      await user.click(administrationToggle());
      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'false');

      await pickVaccine(user, 'Tdap');

      expect(administrationToggle()).toHaveAttribute('aria-expanded', 'true');
      expect(warning()).toHaveTextContent(MMR_WARNING);
    });
  });

  describe('is not looked up when the NDC was not typed', () => {
    const QUICK_PICK: ImmunizationQuickPickData = {
      name: 'Tdap from an MMR box',
      vaccine: TDAP,
      ndc: MMR_NDC,
      mvx: '',
    };

    it('on opening a saved order', async () => {
      const { onChange } = renderForm(form({ medication: TDAP }, { ndc: MMR_NDC }));

      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();
      expect(identifyNdcVaccine).not.toHaveBeenCalled();
    });

    it('in a read-only form', async () => {
      const { onChange } = renderForm(form({ medication: TDAP }, { ndc: MMR_NDC }), { readOnly: true });

      expect(screen.queryByRole('textbox', { name: 'NDC code' })).not.toBeInTheDocument();
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();
    });

    it.each([
      ['a quick pick', (values: ImmunizationFormValues) => applyImmunizationQuickPick(values, QUICK_PICK, true)],
      [
        'a quick pick on a placed order',
        (values: ImmunizationFormValues) => applyImmunizationQuickPick(values, QUICK_PICK, false),
      ],
      ['another order with the same vaccine and NDC', () => form({ medication: TDAP }, { ndc: MMR_NDC })],
    ])('once %s has filled it in, even with the NDC typed before', async (_by, fill) => {
      const { replace, onChange } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(warning()).toHaveTextContent(MMR_WARNING);

      replace(fill);
      expect(warning()).not.toBeInTheDocument();
      const changes = onChange.mock.calls.length;
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);
      await pickVaccine(user, 'MMR');
      await pickVaccine(user, 'Tdap');

      expect(warning()).not.toBeInTheDocument();
      expect(onChange).toHaveBeenCalledTimes(changes + 2);
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a quick pick', (values: ImmunizationFormValues) => applyImmunizationQuickPick(values, QUICK_PICK, true)],
      ['another order with the same vaccine and NDC', () => form({ medication: TDAP }, { ndc: MMR_NDC })],
    ])('while typing pauses, once %s has filled it in', async (_by, fill) => {
      const { replace } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);

      replace(fill);
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(identifyNdcVaccine).not.toHaveBeenCalled();
    });

    it('once the form is cleared, until the NDC is typed again', async () => {
      const { replace } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      replace(() => form());
      await user.type(ndcBlank(), MMR_NDC);
      expect(warning()).not.toBeInTheDocument();

      await typingPauses();
      expect(warning()).toHaveTextContent(MMR_WARNING);
    });
  });

  describe('drops a lookup', () => {
    it('when the form becomes read-only while typing pauses, and does not look the NDC up when it no longer is', async () => {
      const { setProps } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);

      setProps({ readOnly: true });
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);
      setProps({ readOnly: false });
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(identifyNdcVaccine).not.toHaveBeenCalled();
    });

    it('when the form becomes read-only and editable again before typing pauses', async () => {
      const { setProps, saved } = renderForm(form({ medication: MMR }));
      await user.type(ndcBlank(), MMR_NDC);

      setProps({ readOnly: true });
      setProps({ readOnly: false });
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(manufacturerOf(saved())).toEqual(['', undefined]);
      expect(identifyNdcVaccine).not.toHaveBeenCalled();
    });

    it('when the form becomes read-only while warning, for good', async () => {
      const { setProps } = renderForm(form());
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();
      expect(warning()).toHaveTextContent(MMR_WARNING);

      setProps({ readOnly: true });
      expect(warning()).not.toBeInTheDocument();
      setProps({ readOnly: false });
      expect(warning()).not.toBeInTheDocument();
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);
      expect(warning()).not.toBeInTheDocument();
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);

      await retypeNdc(user, MMR_NDC);
      await typingPauses();
      expect(warning()).toHaveTextContent(MMR_WARNING);
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(2);
    });

    it('when the form becomes read-only after identifying a package of the ordered vaccine, for good', async () => {
      const { setProps } = renderForm(form({ medication: MMR }));
      await user.type(ndcBlank(), MMR_NDC);
      await typingPauses();

      setProps({ readOnly: true });
      setProps({ readOnly: false });
      await pickVaccine(user, 'Tdap');
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(identifyNdcVaccine).toHaveBeenCalledTimes(1);

      await retypeNdc(user, MMR_NDC);
      await typingPauses();
      expect(warning()).toHaveTextContent(MMR_WARNING);
    });

    it('when the form is left while typing pauses', async () => {
      const { unmount, onChange } = renderForm(form());
      await user.type(ndcBlank(), BOOSTRIX_NDC);
      const changes = onChange.mock.calls.length;

      unmount();
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(onChange).toHaveBeenCalledTimes(changes);
      expect(identifyNdcVaccine).not.toHaveBeenCalled();
    });
  });

  it('sends nothing of its own with the order or the draft', async () => {
    const { saved } = renderForm(form());
    await user.type(ndcBlank(), BOOSTRIX_NDC);
    await typingPauses();
    expect(saved()).toMatchObject({ typedNdc: { ndc: BOOSTRIX_NDC }, manufacturerSource: 'ndc' });

    const request = immunizationOrderRequest(saved(), 'encounter-1');

    expect(request).toEqual({
      encounterId: 'encounter-1',
      orderId: undefined,
      details: { medication: TDAP, manufacturer: 'GlaxoSmithKline' },
      administrationDetails: { ndc: BOOSTRIX_NDC, mvx: 'SKB' },
    });
    const draft = { ...saved().details, administrationDetails: draftAdministrationDetails(saved()) };
    for (const sent of [request, request.details, request.administrationDetails, draft, draft.administrationDetails]) {
      expect(sent).not.toHaveProperty('typedNdc');
      expect(sent).not.toHaveProperty('manufacturerSource');
    }
  });
});
