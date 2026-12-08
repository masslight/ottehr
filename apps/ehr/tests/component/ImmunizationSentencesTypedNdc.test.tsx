import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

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
  emptyImmunizationForm,
  ImmunizationFormValues,
} from '../../src/features/immunization/components/immunizationForm';
import { ImmunizationSentences } from '../../src/features/immunization/components/ImmunizationSentences';
import { TYPED_NDC_LOOKUP_DELAY_MS } from '../../src/features/immunization/hooks/useTypedNdcLookup';

// ─── Helpers ─────────────────────────────────────────────────────────────────

// The immunization's id is its CVX code. The boxes are rows of the CDC NDC crosswalk.
const TDAP = { id: '115', name: 'Tdap' };
const BOOSTRIX_NDC = '58160-0842-11'; // Tdap, GlaxoSmithKline (SKB)
const ADACEL_NDC = '49281-0400-10'; // Tdap, Sanofi Pasteur (PMC)
const MMR_NDC = '00006-4681-00'; // M-M-R II: MMR (CVX 03), Merck (MSD)

type SentencesProps = Parameters<typeof ImmunizationSentences>[0];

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

const ndcBlank = (): HTMLElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode);
const warning = (): HTMLElement | null => screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch);
/** Longer than the pause the lookup waits for. */
const typingStops = (): Promise<void> =>
  act(() => new Promise((resolve) => setTimeout(resolve, TYPED_NDC_LOOKUP_DELAY_MS + 250)));
const LOOKUP_TIMEOUT = { timeout: TYPED_NDC_LOOKUP_DELAY_MS + 2000 };

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationSentences - a typed NDC', () => {
  it('fills an empty manufacturer from the box once typing stops, and not before', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));

    await userEvent.setup().type(ndcBlank(), BOOSTRIX_NDC);
    expect(saved().administrationDetails).toMatchObject({ ndc: BOOSTRIX_NDC, mvx: '' });

    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('SKB'), LOOKUP_TIMEOUT);
    expect(saved().details.manufacturer).toBe('GlaxoSmithKline');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer)).toHaveTextContent('GlaxoSmithKline');
    expect(warning()).not.toBeInTheDocument();
    // the NDC stays as it was typed
    expect(saved().administrationDetails.ndc).toBe(BOOSTRIX_NDC);
  });

  it.each([
    ['10 digits with hyphens', '58160-842-11'],
    ['11 digits without hyphens', '58160084211'],
    ['10 digits without hyphens', '5816084211'],
    ['the unit-of-use NDC of the syringe', '58160-0842-01'],
  ])('knows the box from %s', async (_spelling, typed) => {
    const { saved } = renderWithState(form({ medication: TDAP }));

    await userEvent.setup().type(ndcBlank(), typed);

    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('SKB'), LOOKUP_TIMEOUT);
    expect(saved().administrationDetails.ndc).toBe(typed);
  });

  it('replaces a manufacturer an earlier lookup filled when another box is typed', async () => {
    const user = userEvent.setup();
    const { saved } = renderWithState(form({ medication: TDAP }));
    await user.type(ndcBlank(), BOOSTRIX_NDC);
    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('SKB'), LOOKUP_TIMEOUT);

    await user.clear(ndcBlank());
    await user.type(ndcBlank(), ADACEL_NDC);

    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('PMC'), LOOKUP_TIMEOUT);
    expect(saved().details.manufacturer).toBe('Sanofi Pasteur');
  });

  it('never replaces a manufacturer picked by hand', async () => {
    const { saved } = renderWithState(form({ medication: TDAP, manufacturer: 'Sanofi Pasteur' }, { mvx: 'PMC' }));

    await userEvent.setup().type(ndcBlank(), BOOSTRIX_NDC);
    await typingStops();

    expect(saved().administrationDetails.mvx).toBe('PMC');
    expect(saved().details.manufacturer).toBe('Sanofi Pasteur');
    expect(warning()).not.toBeInTheDocument();
  });

  it('never replaces a manufacturer picked by hand after a lookup filled one', async () => {
    const user = userEvent.setup();
    const { saved } = renderWithState(form({ medication: TDAP }));
    await user.type(ndcBlank(), BOOSTRIX_NDC);
    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('SKB'), LOOKUP_TIMEOUT);
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer));
    await user.click(await screen.findByRole('option', { name: 'Pfizer, Inc' }));
    expect(saved().administrationDetails.mvx).toBe('PFR');

    await user.clear(ndcBlank());
    await user.type(ndcBlank(), ADACEL_NDC);
    await typingStops();

    expect(saved().administrationDetails.mvx).toBe('PFR');
  });

  it('never replaces a manufacturer typed before the manufacturers list, which has a name and no MVX code', async () => {
    const { saved } = renderWithState(form({ medication: TDAP, manufacturer: 'Some Old Pharma' }));

    await userEvent.setup().type(ndcBlank(), BOOSTRIX_NDC);
    await typingStops();

    expect(saved().details.manufacturer).toBe('Some Old Pharma');
    expect(saved().administrationDetails.mvx).toBe('');
  });

  it('warns under the sentence when the box is another vaccine, without blocking or changing the NDC', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }));

    await userEvent.setup().type(ndcBlank(), MMR_NDC);

    await waitFor(() => expect(warning()).toBeInTheDocument(), LOOKUP_TIMEOUT);
    expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap. Check the box.');
    expect(saved().administrationDetails.ndc).toBe(MMR_NDC);
    // the box's own manufacturer still fills an empty manufacturer
    expect(saved().administrationDetails.mvx).toBe('MSD');
  });

  it('warns about a box of another vaccine and still keeps a manufacturer picked by hand', async () => {
    const { saved } = renderWithState(form({ medication: TDAP, manufacturer: 'Sanofi Pasteur' }, { mvx: 'PMC' }));

    await userEvent.setup().type(ndcBlank(), MMR_NDC);

    await waitFor(() => expect(warning()).toBeInTheDocument(), LOOKUP_TIMEOUT);
    expect(saved().administrationDetails.mvx).toBe('PMC');
  });

  it('takes the warning away as soon as the NDC is changed, and when the right box is typed', async () => {
    const user = userEvent.setup();
    renderWithState(form({ medication: TDAP }));
    await user.type(ndcBlank(), MMR_NDC);
    await waitFor(() => expect(warning()).toBeInTheDocument(), LOOKUP_TIMEOUT);

    await user.clear(ndcBlank());
    expect(warning()).not.toBeInTheDocument();

    await user.type(ndcBlank(), BOOSTRIX_NDC);
    await typingStops();
    expect(warning()).not.toBeInTheDocument();
  });

  it('shows the warning for the immunization picked after the NDC was typed', async () => {
    const user = userEvent.setup();
    renderWithState(form());
    await user.type(ndcBlank(), MMR_NDC);
    await typingStops();
    // no immunization yet: nothing to compare the box with
    expect(warning()).not.toBeInTheDocument();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.type(await screen.findByRole('combobox', { name: 'Immunization' }), 'Tdap');
    await user.click(await screen.findByRole('option', { name: 'Tdap' }));

    expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap. Check the box.');
  });

  it('does nothing for an NDC the crosswalk does not have, or for something that is not an NDC', async () => {
    const user = userEvent.setup();
    const { saved } = renderWithState(form({ medication: TDAP }));

    await user.type(ndcBlank(), '99999-9999-99');
    await typingStops();
    expect(warning()).not.toBeInTheDocument();
    expect(saved().administrationDetails.mvx).toBe('');

    await user.clear(ndcBlank());
    await user.type(ndcBlank(), 'on the box');
    await typingStops();
    expect(warning()).not.toBeInTheDocument();
    expect(saved().administrationDetails.mvx).toBe('');
  });

  it('fills no manufacturer from a box whose manufacturer is not in the manufacturers list', async () => {
    // Known gap: the crosswalk names BRR (Barr Laboratories), which CDC lists as Inactive.
    const { saved } = renderWithState(form({ medication: { id: '143', name: 'Adenovirus types 4 and 7' } }));

    await userEvent.setup().type(ndcBlank(), '51285-0138-50');
    await typingStops();

    expect(saved().administrationDetails.mvx).toBe('');
    expect(saved().details.manufacturer).toBeUndefined();
    expect(warning()).not.toBeInTheDocument();
  });

  it('does not look up an NDC that was not typed here: one saved with the order or filled another way', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }, { ndc: MMR_NDC, lot: 'L1' }));

    await typingStops();

    expect(warning()).not.toBeInTheDocument();
    expect(saved().administrationDetails.mvx).toBe('');
  });

  it('fills the manufacturer but has nothing to warn about for an order placed before the vaccine list', async () => {
    const { saved } = renderWithState(
      form({ medication: { id: 'a3f1c2d4-0000-4000-8000-000000000001', name: 'Tdap (Adacel/Boostrix)' } })
    );

    await userEvent.setup().type(ndcBlank(), MMR_NDC);

    await waitFor(() => expect(saved().administrationDetails.mvx).toBe('MSD'), LOOKUP_TIMEOUT);
    expect(warning()).not.toBeInTheDocument();
  });

  it('looks nothing up on a read-only form', async () => {
    const { saved } = renderWithState(form({ medication: TDAP }, { ndc: MMR_NDC }), { readOnly: true });

    await typingStops();

    expect(warning()).not.toBeInTheDocument();
    expect(saved().administrationDetails.mvx).toBe('');
  });

  it('keeps the Administration part of the order page open while the warning shows', async () => {
    const user = userEvent.setup();
    renderWithState(form({ medication: TDAP }), { collapseAdministration: true });
    const toggle = screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle);
    await user.click(toggle);
    await user.type(ndcBlank(), MMR_NDC);
    await waitFor(() => expect(warning()).toBeInTheDocument(), LOOKUP_TIMEOUT);

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(warning()).toBeInTheDocument();
    expect(ndcBlank()).toBeInTheDocument();

    // correcting the NDC does not close the part under the user; after that it can be closed again
    await user.clear(ndcBlank());
    expect(warning()).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(ndcBlank()).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcCode)).not.toBeInTheDocument();
  });
});
