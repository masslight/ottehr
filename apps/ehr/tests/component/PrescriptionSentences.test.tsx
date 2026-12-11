import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  emptyPrescriptionLine,
  PrescriptionLine,
  withCompound,
  withDirections,
  withProduct,
} from '../../src/features/visits/in-person/components/erx/prescriptionLines';
import {
  NO_DOSE_UNIT_WARNING,
  PrescriptionSentences,
  SAVE_QUICK_PICK_LABEL,
} from '../../src/features/visits/in-person/components/erx/PrescriptionSentences';
import { VisitWeight } from '../../src/features/visits/in-person/components/erx/useVisitWeight';
import { detailed } from './helpers/erxProducts';

/** One drug in every form, as the terminology search returns it. */
const AMOXICILLIN_DRUG = {
  name: 'Amoxicillin',
  strengths: [
    detailed({ strength: '250 mg Cap', ndcs: ['00093310701'] }),
    detailed({ strength: '875 mg Tab', ndcs: ['00093226401'] }),
    detailed({ strength: '250 mg/5ml Susp', ndcs: ['00093415573'] }),
  ],
};

// The searches behind the medication and diagnosis popovers are network calls; the medication one answers with the
// drug above whatever is typed, and any `others` after it. A test sets `failed` to make the search request fail.
const medicationSearch = vi.hoisted(() => ({ failed: false, others: [] as unknown[] }));
vi.mock('../../src/features/visits/shared/hooks/useErxSearch', () => ({
  useSearchMedications: () =>
    medicationSearch.failed
      ? { data: undefined, isFetching: false, isError: true }
      : { data: [AMOXICILLIN_DRUG, ...medicationSearch.others], isFetching: false, isError: false },
}));
// A failed search offers the visit's Report Issue dialog, which reads the visit and the API clients.
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { resourceType: 'Encounter', id: 'encounter-1', status: 'in-progress' } }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehr: undefined }) }));
vi.mock('../../src/hooks/useEvolveUser', () => ({ default: () => undefined }));
vi.mock('../../src/features/admin/patient-education/useIcd10SearchInput', () => ({
  useIcd10SearchInput: () => ({ inputValue: '', setInputValue: () => undefined, options: [], isFetching: false }),
}));

const Harness = ({
  initial,
  onRemove,
  onSaveQuickPick,
  weight,
}: {
  initial: PrescriptionLine;
  onRemove?: () => void;
  onSaveQuickPick?: () => void;
  weight?: VisitWeight;
}): JSX.Element => {
  const [line, setLine] = useState(initial);
  return (
    <PrescriptionSentences
      line={line}
      index={0}
      onChange={setLine}
      onRemove={onRemove}
      quickPicks={[]}
      onQuickPick={() => undefined}
      onSaveQuickPick={onSaveQuickPick}
      visitDiagnoses={[]}
      weight={weight}
      errors={[]}
      readOnly={false}
    />
  );
};

const LIQUIDS = {
  name: 'Amoxicillin',
  strengths: [
    detailed({ strength: '400 mg/5ml Susp', ndcs: ['00093416173'] }),
    detailed({ strength: '250 mg/5ml Susp', ndcs: ['00093415573'] }),
  ],
};

/** A line as picking the drug's first strength leaves it. */
const lineFor = (drug: typeof LIQUIDS): PrescriptionLine =>
  withProduct(emptyPrescriptionLine(), drug, drug.strengths[0]);

/** A whole course, as the blanks would write it. */
const FIELDS = {
  dose: '5',
  route: 'by mouth' as const,
  frequency: 'twice daily',
  durationDays: '10',
  steps: [],
  instructions: '',
  quantityValue: '100',
  quantityUnit: 'Milliliter' as const,
  daysSupply: '10',
  numberOfRefills: '0',
  patientInstructions: 'Take 5 mL by mouth twice daily for 10 days.',
};
const pickDrug = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'medication (empty)' }));
  await user.type(screen.getByRole('combobox', { name: 'Medication' }), 'amox');
  await user.click(await screen.findByRole('option', { name: 'Amoxicillin' }));
};

/** Picks the drug, then a strength: the provider picks both. */
const pickAmoxicillin = async (user: ReturnType<typeof userEvent.setup>, strength = '250 mg Cap'): Promise<void> => {
  await pickDrug(user);
  await user.click(screen.getByRole('button', { name: 'strength (empty)' }));
  await user.click(screen.getByRole('option', { name: strength }));
};

const directionsShown = (): boolean => screen.queryByRole('textbox', { name: 'directions' }) !== null;

describe('PrescriptionSentences', () => {
  it('starts the line with its medication, unnumbered, and waits for one before showing anything else', () => {
    render(<Harness initial={emptyPrescriptionLine()} />);
    expect(screen.queryByText(/Prescription \d:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'medication (empty)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'route (empty)' })).not.toBeInTheDocument();
  });

  it('opens the line with its medication blank first', () => {
    render(<Harness initial={emptyPrescriptionLine()} />);
    const sentence = screen
      .getByRole('button', { name: 'medication (empty)' })
      .closest('.MuiTypography-root') as HTMLElement;
    expect(within(sentence).getAllByRole('button')[0]).toHaveAccessibleName('medication (empty)');
  });

  it('opens the line only once the strength is picked', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickDrug(user);
    expect(directionsShown()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'strength (empty)' }));
    await user.click(screen.getByRole('option', { name: '250 mg Cap' }));
    expect(directionsShown()).toBe(true);
    expect(screen.getByRole('button', { name: 'unit: capsules' })).toBeInTheDocument();
  });

  it('writes the directions and dispense details from the blanks, but never over typed directions', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    await user.click(screen.getByRole('button', { name: 'strength: 250 mg Cap' }));
    await user.click(screen.getByRole('option', { name: '875 mg Tab' }));

    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '1');
    await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'twice daily' }));
    await user.type(screen.getByRole('spinbutton', { name: 'duration' }), '10');

    const directions = screen.getByRole('textbox', { name: 'directions' });
    expect(directions).toHaveValue('Take 1 tablet by mouth twice daily for 10 days.');
    expect(screen.getByRole('spinbutton', { name: 'quantity' })).toHaveValue(20);
    expect(screen.getByRole('spinbutton', { name: 'days supply' })).toHaveValue(10);

    await user.type(directions, ' Take with food.');
    await user.click(screen.getByRole('button', { name: 'frequency: twice daily' }));
    await user.click(screen.getByRole('option', { name: 'three times daily' }));
    expect(directions).toHaveValue('Take 1 tablet by mouth twice daily for 10 days. Take with food.');
    expect(screen.getByRole('spinbutton', { name: 'quantity' })).toHaveValue(30);
  });

  it('adds a "then" step whose blanks join the directions and the quantity, until it is removed', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '2');
    await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'once daily' }));
    await user.type(screen.getByRole('spinbutton', { name: 'duration' }), '1');
    // The sentence's own unit follows the number, as the directions do (the input's value is not in the text).
    expect(screen.getByRole('spinbutton', { name: 'duration' }).closest('.MuiTypography-root')).toHaveTextContent(
      /for\s+day\./
    );

    await user.click(screen.getByRole('button', { name: '+ then (empty)' }));
    await user.type(screen.getByRole('spinbutton', { name: 'step 2 dose' }), '1');
    await user.click(screen.getByRole('button', { name: 'step 2 frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'once daily' }));
    await user.type(screen.getByRole('spinbutton', { name: 'step 2 duration' }), '4');
    expect(
      screen.getByRole('spinbutton', { name: 'step 2 duration' }).closest('.MuiTypography-root')
    ).toHaveTextContent(/for\s+days\./);

    const directions = screen.getByRole('textbox', { name: 'directions' });
    expect(directions).toHaveValue(
      'Take 2 capsules by mouth once daily for 1 day, then 1 capsule by mouth once daily for 4 days.'
    );
    expect(screen.getByRole('spinbutton', { name: 'quantity' })).toHaveValue(6);
    expect(screen.getByRole('spinbutton', { name: 'days supply' })).toHaveValue(5);
    // The links move to the last step; the route stays on the first.
    expect(screen.getAllByRole('button', { name: '+ then (empty)' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^route/ })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Remove step 2' }));
    expect(screen.queryByRole('spinbutton', { name: 'step 2 dose' })).not.toBeInTheDocument();
    expect(directions).toHaveValue('Take 2 capsules by mouth once daily for 1 day.');
    expect(screen.getByRole('spinbutton', { name: 'quantity' })).toHaveValue(2);

    await user.type(directions, ' Finish all.');
    await user.click(screen.getByRole('button', { name: '+ then (empty)' }));
    await user.type(screen.getByRole('spinbutton', { name: 'step 2 dose' }), '1');
    expect(directions).toHaveValue('Take 2 capsules by mouth once daily for 1 day. Finish all.');
  });

  it('reads "as directed" without a dose and leaves the quantity to the provider', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'as directed' }));
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take by mouth as directed.');
    expect(screen.getByRole('spinbutton', { name: 'quantity' })).toHaveValue(null);
  });

  it('offers instructions as a link, appends what is typed, and clears them with a way back', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '1');
    expect(screen.queryByRole('textbox', { name: 'instructions' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ instructions (empty)' }));
    expect(screen.queryByRole('button', { name: '+ instructions (empty)' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'instructions' }), 'with food');
    const directions = screen.getByRole('textbox', { name: 'directions' });
    expect(directions).toHaveValue('Take 1 capsule by mouth, with food.');

    await user.click(screen.getByRole('button', { name: 'Remove instructions' }));
    expect(screen.queryByRole('textbox', { name: 'instructions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ instructions (empty)' })).toBeInTheDocument();
    expect(directions).toHaveValue('Take 1 capsule by mouth.');
  });

  it('offers urgent as a link ending the Substitution sentence until it is wanted, then shows it with a way back', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    // Only once the line's details show.
    expect(screen.queryByRole('button', { name: '+ urgent (empty)' })).not.toBeInTheDocument();
    await pickAmoxicillin(user);
    expect(screen.queryByText('yes')).not.toBeInTheDocument();
    const substitution = (): Element | null =>
      screen.getByRole('button', { name: /^substitution/ }).closest('.MuiTypography-root');
    expect(substitution()).toHaveTextContent(/^Substitution allowed\u2060?\. \+ urgent$/);

    await user.click(screen.getByRole('button', { name: '+ urgent (empty)' }));
    expect(substitution()).toHaveTextContent(/^Substitution allowed\u2060?\. Urgent: yes$/);
    expect(substitution()).toContainElement(screen.getByRole('button', { name: 'Remove urgent' }));
    expect(screen.queryByRole('button', { name: '+ urgent (empty)' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove urgent' }));
    expect(screen.queryByText('yes')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ urgent (empty)' })).toBeInTheDocument();
  });

  it('puts "Save as quick pick" on its own row under the line’s last sentence, for admins only, once it has a medication', async () => {
    const user = userEvent.setup();
    const onSaveQuickPick = vi.fn();
    const { unmount } = render(<Harness initial={emptyPrescriptionLine()} onSaveQuickPick={onSaveQuickPick} />);
    const save = (): HTMLElement => screen.getByRole('button', { name: SAVE_QUICK_PICK_LABEL });
    const sentences = (): HTMLElement[] => screen.getAllByText(/./, { selector: '.MuiTypography-root' });
    /** In no sentence, and after the last one. */
    const underLastSentence = (): void => {
      expect(save().closest('.MuiTypography-root')).toBeNull();
      const all = sentences();
      expect(all[all.length - 1].compareDocumentPosition(save()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    };
    // Nothing on the line yet: nothing to save.
    expect(screen.queryByRole('button', { name: SAVE_QUICK_PICK_LABEL })).not.toBeInTheDocument();

    await pickAmoxicillin(user);
    underLastSentence();
    expect(sentences()[sentences().length - 1]).toHaveTextContent(/^Substitution/);
    await user.click(save());
    expect(onSaveQuickPick).toHaveBeenCalledTimes(1);
    expect(save()).toHaveClass('MuiButton-sizeSmall', 'MuiButton-text');
    expect(within(save()).getByTestId('SaveOutlinedIcon')).toBeInTheDocument();
    unmount();

    render(<Harness initial={emptyPrescriptionLine()} />);
    expect(screen.queryByRole('button', { name: SAVE_QUICK_PICK_LABEL })).not.toBeInTheDocument();
  });

  it('offers "Save as quick pick" only once something is on the line, a product or a compound', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness initial={emptyPrescriptionLine()} onSaveQuickPick={vi.fn()} />);
    expect(screen.queryByRole('button', { name: SAVE_QUICK_PICK_LABEL })).not.toBeInTheDocument();
    await pickAmoxicillin(user);
    expect(screen.getByRole('button', { name: SAVE_QUICK_PICK_LABEL })).toBeInTheDocument();
    unmount();
    render(<Harness initial={withCompound(emptyPrescriptionLine(), {})} onSaveQuickPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: SAVE_QUICK_PICK_LABEL })).toBeInTheDocument();
  });

  it('names the medication and diagnosis popups once: by their search fields, with no heading repeating them', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    // MUI repeats a field's label in its outline's hidden legend; that one isn't seen.
    const shown = (dialog: HTMLElement, text: string): HTMLElement[] =>
      within(dialog)
        .getAllByText(text)
        .filter((element) => !element.closest('legend'));
    await user.click(screen.getByRole('button', { name: 'medication (empty)' }));
    expect(shown(screen.getByRole('dialog', { name: 'Medication' }), 'Medication')).toHaveLength(1);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'add diagnosis (empty)' }));
    expect(shown(screen.getByRole('dialog', { name: 'Diagnosis' }), 'Diagnosis')).toHaveLength(1);
  });

  it('offers removal only when the page passes a remove handler', () => {
    const { unmount } = render(<Harness initial={emptyPrescriptionLine()} />);
    expect(screen.queryByRole('button', { name: 'Remove prescription 1' })).not.toBeInTheDocument();
    unmount();

    render(<Harness initial={emptyPrescriptionLine()} onRemove={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Remove prescription 1' })).toBeInTheDocument();
  });

  it('says the medication search is unavailable when the request fails, and offers the visit’s Report Issue dialog', async () => {
    medicationSearch.failed = true;
    try {
      const user = userEvent.setup();
      render(<Harness initial={emptyPrescriptionLine()} />);
      await user.click(screen.getByRole('button', { name: 'medication (empty)' }));
      await user.type(screen.getByRole('combobox', { name: 'Medication' }), 'amox');
      expect(screen.queryByText('Nothing found for this search criteria')).not.toBeInTheDocument();
      await user.click(await screen.findByRole('button', { name: 'Report an issue' }));
      expect(await screen.findByText('Report Issue')).toBeInTheDocument();
    } finally {
      medicationSearch.failed = false;
    }
  });
});

describe('PrescriptionSentences: opening the line', () => {
  it('opens a medication straight away once its strength is picked', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    expect(screen.getByRole('spinbutton', { name: 'dose' })).toHaveValue(null);
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('');
    // A new strength stays open too.
    await user.click(screen.getByRole('button', { name: 'strength: 250 mg Cap' }));
    await user.click(screen.getByRole('option', { name: '875 mg Tab' }));
    expect(directionsShown()).toBe(true);
  });

  // Review D6: a single dose has no days to fill.
  it('asks for no days for a single dose', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...lineFor(LIQUIDS), dose: '5', route: 'by mouth' }} />);
    await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'once' }));
    expect(screen.queryByRole('spinbutton', { name: 'duration' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 5 mL by mouth once.');
  });

  // Only what sending checks is marked: an empty route isn't, and neither are dose and frequency.
  it("doesn't mark an empty route, dose or frequency as needed", () => {
    render(<Harness initial={{ ...lineFor(LIQUIDS), dose: '', route: '', patientInstructions: 'x' }} />);
    expect(screen.getByRole('button', { name: 'route (empty)' })).not.toHaveAttribute('data-needed');
    expect(screen.getByRole('button', { name: 'frequency (empty)' })).not.toHaveAttribute('data-needed');
    expect(screen.getByRole('spinbutton', { name: 'dose' })).not.toHaveAttribute('data-needed');
  });

  it('opens a line that already has directions (an edited line) shown', () => {
    const { unmount } = render(
      <Harness initial={{ ...lineFor(LIQUIDS), patientInstructions: 'Take 5 mL by mouth twice daily.' }} />
    );
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 5 mL by mouth twice daily.');
    unmount();

    render(<Harness initial={{ ...lineFor(LIQUIDS), dose: '5' }} />);
    expect(screen.getByRole('spinbutton', { name: 'dose' })).toHaveValue(5);
  });
});

describe('PrescriptionSentences: the dose', () => {
  it('is a normal blank with a calculator icon starting its sentence, which opens the calculator under the line only when clicked', async () => {
    const user = userEvent.setup();
    const weight: VisitWeight = { kg: 28.12, takenAt: '2026-10-08T14:00:00Z', thisVisit: true };
    render(<Harness initial={emptyPrescriptionLine()} weight={weight} />);
    await pickAmoxicillin(user);
    const dose = screen.getByRole('spinbutton', { name: 'dose' });
    const icon = screen.getByRole('button', { name: 'Dose calculator' });
    // Before "Take", the sentence's first thing.
    expect(dose.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(icon.parentElement?.firstElementChild).toBe(icon);
    await user.type(dose, '1');
    expect(screen.queryByRole('dialog', { name: 'Dose calculator' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
    await user.click(screen.getByRole('option', { name: 'twice daily' }));

    await user.click(icon);
    const calculator = screen.getByRole('dialog', { name: 'Dose calculator' });
    expect(within(calculator).getByRole('button', { name: 'frequency: twice daily' })).toBeInTheDocument();
    await user.click(within(calculator).getByRole('button', { name: 'per day or per dose: day' }));
    await user.click(screen.getByRole('option', { name: 'dose' }));
    await user.type(within(calculator).getByRole('spinbutton', { name: 'rate' }), '25');
    expect(within(calculator).getByTestId('dose-sentence')).toHaveTextContent('Take 3 capsules by mouth twice daily.');
    await user.click(within(calculator).getByRole('button', { name: 'Use this dose' }));
    expect(screen.queryByRole('dialog', { name: 'Dose calculator' })).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'dose' })).toHaveValue(3);
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 3 capsules by mouth twice daily.');
  });

  it('keeps the nearest measurable dose on a new strength, with how far it is off behind the ⓘ', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} />);
    await pickAmoxicillin(user);
    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '3');
    expect(screen.queryByRole('img', { name: 'dose re-measured' })).not.toBeInTheDocument();
    // 3 × 250 mg = 750 mg: one 875 mg tablet, 17% over; no cut-off.
    await user.click(screen.getByRole('button', { name: 'strength: 250 mg Cap' }));
    await user.click(screen.getByRole('option', { name: '875 mg Tab' }));
    expect(screen.getByRole('spinbutton', { name: 'dose' })).toHaveValue(1);
    await user.hover(screen.getByRole('img', { name: 'dose re-measured' }));
    expect(await screen.findByTestId('dose-note')).toHaveTextContent('1 tablet = 875 mg, 125 mg (17%) over 750 mg');
    // A dose typed over it is the provider's: the note goes.
    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '2');
    expect(screen.queryByRole('img', { name: 'dose re-measured' })).not.toBeInTheDocument();
  });

  // Decision 203 (D9-1): a product with no dose unit has no dose blank, so no bare number is typed; one already on the
  // line (saved before) keeps its blank, to clear it.
  it('warns under the sentence when the product gives the dose no unit, until the directions are typed over', async () => {
    const user = userEvent.setup();
    // As the search returns a product without its dose form: nothing to write "5" in.
    const bare = { name: 'Amoxicillin', strengths: [{ strength: '400 mg/5ml Susp', ndcs: ['00093416173'] }] };
    const { unmount } = render(<Harness initial={withProduct(emptyPrescriptionLine(), bare, bare.strengths[0])} />);
    expect(screen.queryByRole('spinbutton', { name: 'dose' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('line-dose-no-unit')).not.toBeInTheDocument();
    unmount();
    render(
      <Harness initial={withDirections(withProduct(emptyPrescriptionLine(), bare, bare.strengths[0]), { dose: '5' })} />
    );
    expect(screen.getByRole('spinbutton', { name: 'dose' })).toHaveValue(5);
    expect(screen.getByTestId('line-dose-no-unit')).toHaveTextContent(NO_DOSE_UNIT_WARNING);
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 5.');
    await user.type(screen.getByRole('textbox', { name: 'directions' }), ' mL');
    expect(screen.queryByTestId('line-dose-no-unit')).not.toBeInTheDocument();
  });
});

describe('PrescriptionSentences: the dose blank', () => {
  // Decision 203 (D9-1): a powder dosed per packet or capful is dosed in g; a cream has no dose blank.
  it('writes a powder’s dose in g, and has none for a cream', async () => {
    const user = userEvent.setup();
    const peg = {
      name: 'Polyethylene Glycol 3350',
      strengths: [
        {
          strength: '17 GM/SCOOP Powder',
          ndcs: ['11523723401'],
          doseForm: 'Powder for Oral Solution',
          ingredients: [{ name: 'polyethylene glycol 3350', amount: 17000, unit: 'MG', per: 1, perUnit: 'EACH' }],
        },
      ],
    };
    const { unmount } = render(
      <Harness
        initial={withDirections(withProduct(emptyPrescriptionLine(), peg, peg.strengths[0]), {
          frequency: 'once daily',
        })}
      />
    );
    await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '17');
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 17 g by mouth once daily.');
    unmount();
    const mupirocin = {
      name: 'Mupirocin (Topical)',
      strengths: [detailed({ strength: '2% Ointment', ndcs: ['00093101042'] })],
    };
    render(<Harness initial={withProduct(emptyPrescriptionLine(), mupirocin, mupirocin.strengths[0])} />);
    expect(screen.queryByRole('spinbutton', { name: 'dose' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'route: on the skin' })).toBeInTheDocument();
  });
});

describe('PrescriptionSentences: the days supply', () => {
  /** The "Pharmacy dispenses …" sentence's text. */
  const dispenseSentence = (): string =>
    screen.getByText(/^Pharmacy dispenses/).closest('.MuiTypography-root')!.textContent ?? '';

  it('leaves "-day supply" out while the days supply is empty, and reads "10-day supply" once filled', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...lineFor(LIQUIDS), ...FIELDS, daysSupply: '' }} />);
    expect(dispenseSentence()).not.toMatch(/day supply/);
    expect(screen.getByRole('spinbutton', { name: 'days supply' })).toHaveAttribute('placeholder', 'days supply');
    await user.type(screen.getByRole('spinbutton', { name: 'days supply' }), '10');
    expect(dispenseSentence()).toMatch(/-day supply, /);
  });

  it('read-only, leaves an empty days supply out of the sentence', () => {
    render(
      <PrescriptionSentences
        line={{ ...lineFor(LIQUIDS), ...FIELDS, daysSupply: '' }}
        index={0}
        onChange={() => undefined}
        quickPicks={[]}
        onQuickPick={() => undefined}
        visitDiagnoses={[]}
        errors={[]}
        readOnly
      />
    );
    expect(dispenseSentence()).not.toMatch(/day supply|days supply/);
    expect(dispenseSentence()).toMatch(/, 0 refills\.$/);
  });
});
