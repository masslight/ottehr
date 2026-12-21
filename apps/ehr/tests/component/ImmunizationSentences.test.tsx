import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime, Settings } from 'luxon';
import { ReactNode, useState } from 'react';
import { vaccineSiteLocations } from 'utils/lib/types/api/medication-administration.types';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import { ImmunizationOrder } from 'utils/lib/types/data/immunization/types';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const catalog = vi.hoisted(() => ({
  state: {} as { data?: { id: string; name: string; catalogId: string }[]; isError: boolean },
}));

vi.mock('src/features/visits/in-person/hooks/useImmunization', () => ({
  useVaccineCatalog: () => catalog.state,
}));

type LotsQuery = { catalogMedicationId?: string; locationId?: string; enabled?: boolean };
const inventory = vi.hoisted(() => ({ lots: {} as Record<string, unknown[]>, queries: [] as LotsQuery[] }));

vi.mock('src/features/admin/inventory/inventory.queries', () => ({
  useInventoryLotsOnHand: (query: LotsQuery) => {
    inventory.queries.push(query);
    return { data: inventory.lots[`${query.catalogMedicationId}@${query.locationId}`] };
  },
}));

vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [{ resourceId: 'cond-1', display: 'Z23 - Encounter for immunization' }],
}));

vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [{ id: 'prov-1', name: 'Dr. Test' }], isLoading: false }),
}));

vi.mock('src/components/input/CptCodesInput', () => ({
  CptCodesInput: () => <div data-testid="cpt-codes-input" />,
}));

import { dataTestIds } from '../../src/constants/data-test-ids';
import {
  emptyImmunizationForm,
  immunizationFormFromOrder,
  ImmunizationFormValues,
} from '../../src/features/immunization/components/immunizationForm';
import {
  EMPTY_VACCINE_CATALOG_MESSAGE,
  VACCINE_CATALOG_FAILED_MESSAGE,
} from '../../src/features/immunization/components/ImmunizationMenu';
import {
  ImmunizationSentences,
  SAVE_QUICK_PICK_LABEL,
} from '../../src/features/immunization/components/ImmunizationSentences';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TDAP = { id: '115', name: 'Tdap' };

// The practice's catalog as the order form gets it: active vaccines, sorted by name.
const CATALOG = ['20', '03', '115', '21', '52', '141']
  .map((cvx) => ({ id: cvx, name: findCvxVaccine(cvx)!.name, catalogId: `catalog-${cvx}` }))
  .sort((a, b) => a.name.localeCompare(b.name));

beforeEach(() => {
  catalog.state = { data: CATALOG, isError: false };
  inventory.lots = {};
  inventory.queries = [];
});
const MERCK = MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === 'MSD')!;

const QUICK_PICK = {
  id: 'qp-1',
  name: 'Adult booster 0.5 mL IM',
  vaccine: TDAP,
  dose: '0.5',
  units: 'ml',
};

const form = (
  details: ImmunizationFormValues['details'] = {},
  administrationDetails: ImmunizationFormValues['administrationDetails'] = {}
): ImmunizationFormValues => {
  const empty = emptyImmunizationForm();
  return {
    details: { ...empty.details, ...details },
    administrationDetails: { ...empty.administrationDetails, ...administrationDetails },
  };
};

type SentencesProps = Parameters<typeof ImmunizationSentences>[0];

const renderSentences = (
  values: ImmunizationFormValues,
  props: Partial<SentencesProps> = {}
): { onChange: ReturnType<typeof vi.fn>; onQuickPick: ReturnType<typeof vi.fn> } => {
  const onChange = vi.fn();
  const onQuickPick = vi.fn();
  render(
    <ImmunizationSentences
      values={values}
      onChange={onChange}
      quickPicks={[QUICK_PICK]}
      onQuickPick={onQuickPick}
      errors={[]}
      readOnly={false}
      {...props}
    />
  );
  return { onChange, onQuickPick };
};

/** The sentences over real state, so typing into a blank shows and the last values can be read. */
const renderWithState = (
  start: ImmunizationFormValues,
  props: Partial<SentencesProps> = {}
): { saved: () => ImmunizationFormValues } => {
  let saved = start;
  const Harness = (): ReactNode => {
    const [values, setValues] = useState(start);
    saved = values;
    return (
      <ImmunizationSentences
        values={values}
        onChange={setValues}
        quickPicks={[]}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
        {...props}
      />
    );
  };
  render(<Harness />);
  return { saved: () => saved };
};

const isNeeded = (testId: string): boolean => screen.getByTestId(testId).hasAttribute('data-needed');

const ADMINISTRATION_BLANKS = [
  dataTestIds.vaccineDetailsPage.administeredDate,
  dataTestIds.vaccineDetailsPage.administeredTime,
  dataTestIds.vaccineDetailsPage.lotNumber,
  dataTestIds.vaccineDetailsPage.expiredDate,
  dataTestIds.vaccineDetailsPage.ndcCode,
  dataTestIds.orderVaccinePage.manufacturer,
  dataTestIds.vaccineDetailsPage.visGivenDate,
];

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationSentences - the order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('marks the blanks the order requires, and only those', () => {
    renderSentences(form());

    expect(isNeeded(dataTestIds.orderVaccinePage.vaccine)).toBe(true);
    expect(isNeeded(dataTestIds.orderVaccinePage.dose)).toBe(true);
    expect(isNeeded(dataTestIds.orderVaccinePage.units)).toBe(true);
    expect(isNeeded(dataTestIds.orderVaccinePage.orderedBy)).toBe(true);
    expect(isNeeded(dataTestIds.orderVaccinePage.associatedDx)).toBe(false);
    expect(isNeeded(dataTestIds.orderVaccinePage.route)).toBe(false);
    expect(isNeeded(dataTestIds.orderVaccinePage.location)).toBe(false);
    for (const blank of [...ADMINISTRATION_BLANKS, dataTestIds.vaccineDetailsPage.cptCode]) {
      expect(isNeeded(blank)).toBe(false);
    }
  });

  it('reads as a sentence, with "via" between the units and the route', () => {
    renderSentences(
      form({
        medication: TDAP,
        dose: '1',
        units: 'ml',
        route: '26643006',
        location: { code: '123851003', name: 'Mouth' },
        orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
      })
    );

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.dose)).toHaveValue(1);
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.units)).toHaveTextContent('mL');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.route)).toHaveTextContent('oral route');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.location)).toHaveTextContent('mouth');
    // the dose is an input, so its value is not part of the sentence's text
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.route).closest('.MuiTypography-root')).toHaveTextContent(
      /^Give mL via oral route in the mouth\S?\.$/
    );
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine).closest('.MuiTypography-root')).toHaveTextContent(
      /^Tdap for add diagnosis\S?\.$/
    );
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy)).toHaveTextContent('Dr. Test');
  });

  it('offers the vaccine site list in its own order, and picking a site saves its code and name', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.location));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(
      vaccineSiteLocations.map((site) => site.name)
    );
    // the in-house medication sites are not offered
    expect(screen.queryByRole('option', { name: 'given via nebulizer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Volume divided - Left vastus lateralis' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('option', { name: 'Left thigh (vastus lateralis)' }));
    expect(saved().details.location).toEqual({ code: '61396006', name: 'Left thigh (vastus lateralis)' });
  });

  it('a site saved from the medication list still reads, and stays offered until another is picked', async () => {
    renderSentences(form({ medication: TDAP, location: { code: '206007', name: 'Left Gluteus Maximus' } }));
    const location = screen.getByTestId(dataTestIds.orderVaccinePage.location);
    expect(location).toHaveTextContent(/left gluteus maximus/i);

    await userEvent.setup().click(location);
    expect(screen.getByRole('option', { name: 'Left Gluteus Maximus' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Left gluteus' })).toBeInTheDocument();
  });

  it('reads a saved site that shares its code with a vaccine site by its own name, until the vaccine site replaces it', async () => {
    const divided = { code: '16217701000119102', name: 'Volume divided - Left deltoid' };
    const { saved } = renderWithState(form({ medication: TDAP, location: divided }));
    const user = userEvent.setup();
    const location = screen.getByTestId(dataTestIds.orderVaccinePage.location);

    expect(location).toHaveTextContent(/volume divided - left deltoid/i);
    await user.click(location);
    expect(screen.getByRole('option', { name: divided.name })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Left deltoid' }));

    expect(saved().details.location).toEqual({ code: divided.code, name: 'Left deltoid' });
  });

  it('reads a saved site named as a vaccine site but for its case as that site, without offering it twice', async () => {
    renderSentences(form({ medication: TDAP, location: { code: '16217701000119102', name: 'Left Deltoid' } }));
    const location = screen.getByTestId(dataTestIds.orderVaccinePage.location);

    expect(location).toHaveTextContent(/^left deltoid$/i);
    await userEvent.setup().click(location);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      ...vaccineSiteLocations.map((site) => site.name),
      'Clear',
    ]);
  });

  it("offers the vaccines of the practice's catalog in the immunization menu, and only those", async () => {
    renderSentences(form());

    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));

    const options = within(screen.getByRole('listbox', { name: 'Vaccines' })).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(CATALOG.map((vaccine) => vaccine.name));
  });

  it.each([
    ['while the catalog loads', { isError: false }, 'Loading vaccines…'],
    ['when the catalog cannot be loaded', { isError: true }, VACCINE_CATALOG_FAILED_MESSAGE],
    ['when the catalog has no active vaccine', { data: [], isError: false }, EMPTY_VACCINE_CATALOG_MESSAGE],
  ])('offers no vaccine and says why %s', async (_when, state, message) => {
    catalog.state = state;
    renderSentences(form());

    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));

    expect(within(screen.getByRole('listbox', { name: 'Vaccines' })).queryAllByRole('option')).toEqual([]);
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('says no vaccine matches the search, apart from an empty catalog', async () => {
    renderSentences(form());
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.type(screen.getByRole('combobox', { name: 'Immunization' }), 'zoster');

    expect(screen.getByText('No vaccines match')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_VACCINE_CATALOG_MESSAGE)).not.toBeInTheDocument();
  });

  it('picking a vaccine from the menu fills only the vaccine: its CVX code with its catalog entry', async () => {
    const values = form({ dose: '1', orderedProvider: { id: 'prov-1', name: 'Dr. Test' } });
    const { onChange, onQuickPick } = renderSentences(values);
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.type(screen.getByRole('combobox', { name: 'Immunization' }), 'tdap');
    // a string name matches the whole option, so this is "Tdap" and not "Tdap, Td, ..." or another containing it
    await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name: 'Tdap' }));

    expect(onQuickPick).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith({
      ...values,
      details: { ...values.details, medication: { ...TDAP, catalogId: 'catalog-115' } },
    });
  });

  it('lists quick picks by their name or vaccine, and picking one hands it to the caller', async () => {
    const { onChange, onQuickPick } = renderSentences(form());
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.type(screen.getByRole('combobox', { name: 'Immunization' }), 'tdap');
    const quickPicks = screen.getByRole('listbox', { name: 'Quick picks' });
    await user.click(within(quickPicks).getByRole('option', { name: 'Adult booster 0.5 mL IM' }));

    expect(onQuickPick).toHaveBeenCalledWith(QUICK_PICK);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('scrolls a row the keyboard moves to into view through every scrolling box, and never a row the pointer is on', async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderSentences(form());
      const user = userEvent.setup();
      await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
      await user.click(screen.getByRole('combobox', { name: 'Immunization' }));
      const vaccines = within(screen.getByRole('listbox', { name: 'Vaccines' })).getAllByRole('option');

      await user.hover(vaccines[3]);
      expect(vaccines[3]).toHaveAttribute('aria-selected', 'true');
      expect(scrollIntoView).not.toHaveBeenCalled();

      await user.keyboard('{ArrowDown}');
      expect(vaccines[4]).toHaveAttribute('aria-selected', 'true');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollIntoView.mock.contexts[0]).toBe(vaccines[4]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('says so while the quick picks load', async () => {
    renderSentences(form(), { quickPicks: [], quickPicksLoading: true });

    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));

    expect(screen.getByText('Loading quick picks…')).toBeInTheDocument();
    expect(screen.queryByText('No quick picks yet')).not.toBeInTheDocument();
  });

  it.each([
    ['the catalog has loaded', { data: CATALOG, isError: false }],
    ['the catalog cannot be loaded but quick picks do not need it', { isError: true }],
  ])('says there are no quick picks yet when the practice has none and %s', async (_when, state) => {
    catalog.state = state;
    renderSentences(form(), { quickPicks: [] });

    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));

    expect(screen.getByText('No quick picks yet')).toBeInTheDocument();
  });

  it('offers the vaccine list alone where no quick pick can be applied', async () => {
    renderSentences(form(), { quickPicks: undefined });

    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));

    expect(screen.getByRole('listbox', { name: 'Vaccines' })).toBeInTheDocument();
    expect(screen.queryByRole('listbox', { name: 'Quick picks' })).not.toBeInTheDocument();
  });

  it('picks the diagnosis from the visit, and takes it away again', async () => {
    const { saved } = renderWithState(form());
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.associatedDx));
    await user.click(await screen.findByRole('option', { name: 'Z23 - Encounter for immunization' }));
    expect(saved().details.associatedDx).toEqual({ resourceId: 'cond-1', display: 'Z23 - Encounter for immunization' });
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.associatedDx)).toHaveTextContent(
      'Z23 - Encounter for immunization'
    );

    await user.click(screen.getByRole('button', { name: 'Remove diagnosis' }));
    expect(saved().details.associatedDx).toBeUndefined();
  });

  it('picks the ordering provider from the providers', async () => {
    const { saved } = renderWithState(form());
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy));
    await user.click(await screen.findByRole('option', { name: 'Dr. Test' }));

    expect(saved().details.orderedProvider).toEqual({ id: 'prov-1', name: 'Dr. Test' });
  });

  it('names the ordering provider as the provider list does, and by the saved name when not listed', () => {
    renderSentences(form({ orderedProvider: { id: 'prov-1', name: 'Dr. Test, MD' } }));
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy)).toHaveTextContent(/^Dr\. Test$/);
    cleanup();

    renderSentences(form({ orderedProvider: { id: 'prov-gone', name: 'Dr. Former, MD' } }));
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy)).toHaveTextContent(/^Dr\. Former, MD$/);
  });

  it('offers instructions as a link until opened, then takes several lines', async () => {
    const { saved } = renderWithState(form());
    const user = userEvent.setup();

    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.instructions)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /\+ instructions/ }));

    const instructions = screen.getByTestId(dataTestIds.orderVaccinePage.instructions);
    expect(instructions.tagName).toBe('TEXTAREA');
    await user.type(instructions, 'After consent{Enter}Observe 15 minutes');
    expect(saved().details.instructions).toBe('After consent\nObserve 15 minutes');

    await user.click(screen.getByRole('button', { name: 'Remove instructions' }));
    expect(saved().details.instructions).toBe('');
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.instructions)).not.toBeInTheDocument();
  });

  it('shows saved instructions without asking to open them', () => {
    renderSentences(form({ instructions: 'After consent' }));

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.instructions)).toHaveValue('After consent');
  });

  it('lists what is missing once the caller reports it, as an alert', () => {
    renderSentences(form(), { errors: ['Pick the immunization', 'Enter the dose'] });

    expect(screen.getByRole('alert')).toHaveTextContent(/^Pick the immunization\. Enter the dose\.$/);
  });

  it('lets admins save a form that has a vaccine as a quick pick', async () => {
    const onSaveQuickPick = vi.fn();
    renderSentences(form(), { onSaveQuickPick });
    expect(screen.queryByRole('button', { name: SAVE_QUICK_PICK_LABEL })).not.toBeInTheDocument();

    renderSentences(form({ medication: TDAP }), { onSaveQuickPick });
    await userEvent.setup().click(screen.getByRole('button', { name: SAVE_QUICK_PICK_LABEL }));
    expect(onSaveQuickPick).toHaveBeenCalledTimes(1);
  });

  it('shows the values as plain text, with nothing to change, when read-only', () => {
    renderSentences(
      form({ medication: TDAP, dose: '0.5', instructions: 'After consent\nObserve 15 minutes' }, { lot: 'L-42' }),
      { readOnly: true, onSaveQuickPick: vi.fn() }
    );

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.dose)).toHaveTextContent('0.5');
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber)).toHaveTextContent('L-42');
    // the instructions keep their lines
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.instructions)).toHaveStyle({ whiteSpace: 'pre-wrap' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('ImmunizationSentences - the administration details', () => {
  it('shows them as sentences with the saved values, and has no CVX or MVX input', () => {
    renderSentences(
      form(
        { medication: TDAP, manufacturer: MERCK.name },
        { lot: 'L-42', ndc: '00006-4681-00', expDate: '2027-01-31', mvx: 'MSD' }
      )
    );

    expect(screen.getByRole('heading', { name: 'Administration' })).toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber)).toHaveValue('L-42');
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode)).toHaveValue('00006-4681-00');
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.expiredDate)).toHaveValue('01/31/2027');
    // the manufacturer reads by its name; its MVX code is saved with it, never typed
    const manufacturer = screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer);
    expect(manufacturer).toHaveTextContent(/^Merck and Co., Inc.$/);
    // a name that ends in a full stop ends the sentence with it
    expect(manufacturer.closest('.MuiTypography-root')).toHaveTextContent(/^Manufacturer Merck and Co., Inc\.$/);
    expect(screen.queryByText(/CVX/)).not.toBeInTheDocument();
    expect(screen.queryByText(/MVX/)).not.toBeInTheDocument();
  });

  it('ends the manufacturer sentence with a full stop when the name has none', () => {
    renderSentences(form({ manufacturer: 'Pfizer, Inc' }, { mvx: 'PFR' }));

    expect(
      screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer).closest('.MuiTypography-root')
    ).toHaveTextContent(/^Manufacturer Pfizer, Inc\S?\.$/);
  });

  it('picks the manufacturer from the MVX list, which sets its name and its MVX code together', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer));
    expect(within(screen.getByRole('listbox', { name: 'Manufacturer' })).getAllByRole('option')).toHaveLength(
      MVX_MANUFACTURERS.length
    );
    await user.type(screen.getByRole('textbox', { name: 'Filter manufacturer' }), 'merck and');
    await user.click(screen.getByRole('option', { name: MERCK.name }));

    expect(saved().details.manufacturer).toBe(MERCK.name);
    expect(saved().administrationDetails.mvx).toBe('MSD');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer)).toHaveTextContent(MERCK.name);
  });

  it('clears the manufacturer and its MVX code together', async () => {
    const { saved } = renderWithState(form({ manufacturer: MERCK.name }, { mvx: 'MSD' }));
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer));
    await user.click(screen.getByRole('option', { name: 'Clear' }));

    expect(saved().details.manufacturer).toBe('');
    expect(saved().administrationDetails.mvx).toBe('');
  });

  it('shows a manufacturer and MVX code typed before the list, until one from the list replaces them', async () => {
    const { saved } = renderWithState(form({ manufacturer: 'example' }, { mvx: '1111fff' }));
    const user = userEvent.setup();

    const manufacturer = screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer);
    expect(manufacturer).toHaveTextContent('example (MVX 1111fff)');
    // untouched, they are saved as they were
    expect(saved()).toMatchObject({ details: { manufacturer: 'example' }, administrationDetails: { mvx: '1111fff' } });

    await user.click(manufacturer);
    expect(screen.getByRole('option', { name: 'example (MVX 1111fff)' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: MERCK.name }));

    expect(saved()).toMatchObject({ details: { manufacturer: MERCK.name }, administrationDetails: { mvx: 'MSD' } });
  });

  it('reads "VIS given to the patient on [date]", with no way to say it was not given', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));
    const user = userEvent.setup();

    expect(screen.getByText(/VIS given to the patient on/)).toBeInTheDocument();
    expect(screen.queryByText(/not given/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    await user.click(screen.getByTestId(dataTestIds.vaccineDetailsPage.visGivenDate));
    await user.keyboard('11102026');

    expect(saved().administrationDetails).toMatchObject({ visGivenDate: '2026-11-10', visGiven: true });
  });

  it('a cleared VIS date is a VIS not recorded as given', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }, { visGivenDate: '2026-11-10', visGiven: true }));
    const user = userEvent.setup();

    await user.clear(screen.getByTestId(dataTestIds.vaccineDetailsPage.visGivenDate));

    expect(saved().administrationDetails.visGivenDate).toBeUndefined();
    expect(saved().administrationDetails.visGiven).toBe(false);
  });

  it('marks what administering requires on the details card: everything but the CPT codes', () => {
    renderSentences(form({ medication: TDAP }), { needAdministration: true });

    for (const blank of ADMINISTRATION_BLANKS) expect(isNeeded(blank)).toBe(true);
    expect(isNeeded(dataTestIds.vaccineDetailsPage.cptCode)).toBe(false);
  });

  it('opens the CPT code search from its blank and reads the picked codes', async () => {
    renderSentences(
      form(
        {},
        {
          cptCodes: [
            { code: '90715', display: 'Tdap' },
            { code: '90471', display: 'Immunization admin' },
          ],
        }
      )
    );

    const cptCodes = screen.getByTestId(dataTestIds.vaccineDetailsPage.cptCode);
    expect(cptCodes).toHaveTextContent('90715, 90471');
    await userEvent.setup().click(cptCodes);
    expect(screen.getByTestId('cpt-codes-input')).toBeInTheDocument();
  });

  it('correcting the time of a dose given on another day keeps that day', async () => {
    const givenEarlier = DateTime.fromISO('2026-11-10T09:30:00').toISO()!;
    const { saved } = renderWithState(form({ medication: TDAP }, { administeredDateTime: givenEarlier }));
    const user = userEvent.setup();
    const date = screen.getByTestId(dataTestIds.vaccineDetailsPage.administeredDate);
    const time = screen.getByTestId(dataTestIds.vaccineDetailsPage.administeredTime);

    // A click picks the hour and Backspace empties it. The picker then hands over an invalid date, which used to
    // empty both blanks; once the hour was typed again, the day was taken from today.
    await user.click(time);
    await user.keyboard('{Backspace}');
    expect(time).toHaveValue('hh:30 AM');
    expect(date).toHaveValue('11/10/2026');
    expect(saved().administrationDetails.administeredDateTime).toBe(givenEarlier);

    await user.keyboard('10');
    expect(time).toHaveValue('10:30 AM');
    expect(date).toHaveValue('11/10/2026');
    const given = DateTime.fromISO(saved().administrationDetails.administeredDateTime ?? '');
    expect(given.toFormat('yyyy-MM-dd HH:mm')).toBe('2026-11-10 10:30');
    expect(saved().unfinishedDates).toEqual({});
  });

  it('emptying a part of the expiration date leaves the rest of it to finish', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }, { expDate: '2027-01-15' }));
    const user = userEvent.setup();
    const expiry = screen.getByTestId(dataTestIds.vaccineDetailsPage.expiredDate);

    await user.click(expiry);
    await user.keyboard('{Backspace}');
    // the whole date used to be emptied
    expect(expiry).toHaveValue('MM/15/2027');

    await user.keyboard('02');
    expect(expiry).toHaveValue('02/15/2027');
    expect(saved().administrationDetails.expDate).toBe('2027-02-15');
  });

  it('keeps a two-digit year in the expiration date blank, unsaved, until the year is typed in full', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));
    const user = userEvent.setup();
    const expiry = screen.getByTestId(dataTestIds.vaccineDetailsPage.expiredDate);

    await user.click(expiry);
    await user.keyboard('010130');

    // "30" is the year 30: it used to be saved, and only the server turned it down
    expect(expiry).toHaveValue('01/01/0030');
    expect(saved().administrationDetails.expDate).toBe('');
    expect(saved().unfinishedDates?.expDate?.year).toBe(30);
  });

  it('a typed given date keeps the date and opens at the current time', async () => {
    // Browsers give the years typed on the way to 2026 (0002, 0020, 0202) offsets with seconds (-04:56:02);
    // an IANA default zone does the same here, where Node's system zone rounds them to whole minutes.
    const defaultZone = Settings.defaultZone;
    Settings.defaultZone = 'America/New_York';
    try {
      const { saved } = renderWithState(form());
      const user = userEvent.setup();
      await user.click(screen.getByTestId(dataTestIds.vaccineDetailsPage.administeredDate));
      await user.keyboard('11112026');

      const given = DateTime.fromISO(saved().administrationDetails.administeredDateTime ?? '');
      expect(given.toISODate()).toBe('2026-11-11');
      expect(
        Math.abs(
          given
            .set({ year: 2026, month: 11, day: 11 })
            .diff(DateTime.now().set({ year: 2026, month: 11, day: 11 }), 'minutes').minutes
        )
      ).toBeLessThan(2);
    } finally {
      Settings.defaultZone = defaultZone;
    }
  });
});

describe('ImmunizationSentences - Administration on the order page', () => {
  const filled = (): ImmunizationFormValues =>
    form({ medication: TDAP }, { lot: 'L-42', cptCodes: [{ code: '90715', display: 'Tdap' }] });

  it('starts collapsed under a summary of what it holds, and opens on a click', async () => {
    renderWithState(filled(), { collapseAdministration: true });

    const toggle = screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId(dataTestIds.vaccineDetailsPage.lotNumber)).not.toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).toHaveTextContent(
      'Lot L-42 · CPT 90715'
    );

    await userEvent.setup().click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber)).toHaveValue('L-42');
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.administrationSummary)).not.toBeInTheDocument();
  });

  it('shows no summary when nothing is filled', () => {
    renderWithState(form(), { collapseAdministration: true });

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle)).toBeInTheDocument();
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.administrationSummary)).not.toBeInTheDocument();
  });

  it('is always open on the details card', () => {
    renderSentences(filled());

    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.administrationToggle)).not.toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber)).toBeInTheDocument();
  });
});

describe('ImmunizationSentences - the lot from stock', () => {
  const TDAP_IN_CATALOG = { ...TDAP, catalogId: 'catalog-115' };
  const SKB = MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === 'SKB')!;
  const stockLot = (lotNumber: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: `lot-${lotNumber}`,
    catalogMedicationId: 'catalog-115',
    locationId: 'loc-1',
    lotNumber,
    expirationDate: '2099-01-31',
    ndc: '58160-0842-11',
    manufacturer: SKB.name,
    mvx: 'SKB',
    fundingSource: 'private',
    onHand: 5,
    unit: 'dose',
    status: 'active',
    ...overrides,
  });
  const ordered = (
    administrationDetails: ImmunizationFormValues['administrationDetails'] = {}
  ): ImmunizationFormValues => form({ medication: TDAP_IN_CATALOG, dose: '0.5', units: 'ml' }, administrationDetails);
  const lotBlank = (): HTMLElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber);

  beforeEach(() => {
    inventory.lots = {
      'catalog-115@loc-1': [stockLot('A1'), stockLot('B2', { expirationDate: '2099-06-30', ndc: '58160-0842-52' })],
    };
  });

  it("asks for the lots of the order's catalog vaccine at the visit's location", () => {
    renderSentences(ordered(), { locationId: 'loc-1' });

    expect(inventory.queries).toContainEqual({
      catalogMedicationId: 'catalog-115',
      locationId: 'loc-1',
      enabled: true,
    });
  });

  it('offers the lots on hand in the lot blank', async () => {
    renderSentences(ordered(), { locationId: 'loc-1' });

    await userEvent.setup().click(lotBlank());

    expect(within(screen.getByRole('listbox', { name: 'Lots on hand' })).getAllByRole('option')).toHaveLength(2);
  });

  it.each([
    ['nothing of the vaccine is on hand there', ordered(), 'loc-2'],
    ['the order was placed before the catalog', form({ medication: TDAP }), 'loc-1'],
    ['the visit has no location', ordered(), undefined],
  ])('keeps the lot a blank to type in when %s', async (_case, values, locationId) => {
    inventory.lots['catalog-115@loc-2'] = [];
    const { saved } = renderWithState(values, { locationId });

    await userEvent.setup().type(lotBlank(), 'T-9');

    expect(saved().administrationDetails.lot).toBe('T-9');
  });

  it('shows the lot as plain text on a read-only visit, even with lots on hand', () => {
    renderSentences(ordered({ lot: 'A1' }), { locationId: 'loc-1', readOnly: true });

    expect(lotBlank()).toHaveTextContent('A1');
    expect(lotBlank()).not.toHaveAttribute('role');
    expect(inventory.queries).toContainEqual({
      catalogMedicationId: 'catalog-115',
      locationId: 'loc-1',
      enabled: false,
    });
  });

  it('a picked lot fills its number, expiration date, NDC and manufacturer, and nothing else', async () => {
    const start = ordered({ cptCodes: [{ code: '90715', display: 'Tdap' }] });
    const { saved } = renderWithState(start, { locationId: 'loc-1' });
    const user = userEvent.setup();

    await user.click(lotBlank());
    await user.click(screen.getByRole('option', { name: /^Lot B2/ }));

    expect(saved()).toEqual({
      details: { ...start.details, manufacturer: SKB.name },
      administrationDetails: {
        ...start.administrationDetails,
        lot: 'B2',
        expDate: '2099-06-30',
        ndc: '58160-0842-52',
        mvx: 'SKB',
      },
      unfinishedDates: {},
      lotDetailsFor: 'B2',
    });
    expect(lotBlank()).toHaveTextContent('B2');
  });

  it('a lot typed over a picked one drops what came with the picked lot', async () => {
    const picked = form(
      { medication: TDAP_IN_CATALOG, dose: '0.5', units: 'ml', manufacturer: SKB.name },
      { lot: 'A1', expDate: '2099-01-31', ndc: '58160-0842-11', mvx: 'SKB' }
    );
    const { saved } = renderWithState(picked, { locationId: 'loc-1' });
    const user = userEvent.setup();

    await user.click(lotBlank());
    await user.type(screen.getByRole('textbox', { name: "Or type a lot that isn't listed" }), 'Z9');

    expect(saved().administrationDetails).toMatchObject({ lot: 'Z9', expDate: '', ndc: '', mvx: '' });
    expect(saved().details.manufacturer).toBe('');
  });

  it("a lot typed over a picked one drops the rest of the picked lot's expiration date left half-changed", async () => {
    const picked = form(
      { medication: TDAP_IN_CATALOG, dose: '0.5', units: 'ml', manufacturer: SKB.name },
      { lot: 'A1', expDate: '2099-01-31', ndc: '58160-0842-11', mvx: 'SKB' }
    );
    const { saved } = renderWithState(picked, { locationId: 'loc-1' });
    const user = userEvent.setup();
    const expiry = screen.getByTestId(dataTestIds.vaccineDetailsPage.expiredDate);
    await user.click(expiry);
    await user.keyboard('{Backspace}');
    expect(expiry).toHaveValue('MM/31/2099');

    await user.click(lotBlank());
    await user.type(screen.getByRole('textbox', { name: "Or type a lot that isn't listed" }), 'Z9');

    expect(expiry).toHaveValue('');
    expect(saved().administrationDetails.expDate).toBe('');
    expect(saved().unfinishedDates).toEqual({});
  });

  it.each([
    [
      'while other lots are',
      'loc-1',
      async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
        await user.click(lotBlank());
        return screen.getByRole('textbox', { name: "Or type a lot that isn't listed" });
      },
    ],
    ['while no lot is', 'loc-2', async (): Promise<HTMLElement> => lotBlank()],
  ])(
    "a lot typed over a saved order's lot that is no longer on hand drops what came with that lot %s",
    async (_case, locationId, lotInput) => {
      inventory.lots['catalog-115@loc-2'] = [];
      const order: ImmunizationOrder = {
        id: 'order-1',
        status: 'pending',
        encounterId: 'enc-1',
        details: {
          medication: TDAP_IN_CATALOG,
          dose: '0.5',
          units: 'ml',
          manufacturer: SKB.name,
          orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
          orderedDateTime: '2026-11-09T10:00:00Z',
        },
        administrationDetails: {
          lot: 'C3',
          expDate: '2099-03-31',
          ndc: '58160-0842-11',
          mvx: 'SKB',
          cvx: '115',
          administeredProvider: { id: '', name: '' },
          administeredDateTime: '',
        },
      };
      const { saved } = renderWithState(immunizationFormFromOrder(order), { locationId });
      const user = userEvent.setup();

      const input = await lotInput(user);
      await user.clear(input);
      await user.type(input, 'Z9');

      expect(saved().administrationDetails).toMatchObject({ lot: 'Z9', expDate: '', ndc: '', mvx: '' });
      expect(saved().details.manufacturer).toBe('');
    }
  );

  it("asks for the other vaccine's lots once the vaccine is changed, and keeps the lot details", async () => {
    const { saved } = renderWithState(ordered({ lot: 'A1' }), { locationId: 'loc-1' });
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.type(screen.getByRole('combobox', { name: 'Immunization' }), 'MMR');
    await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getAllByRole('option')[0]);

    expect(inventory.queries.at(-1)).toEqual({ catalogMedicationId: 'catalog-03', locationId: 'loc-1', enabled: true });
    expect(saved().administrationDetails.lot).toBe('A1');
  });
});
