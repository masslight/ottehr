import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { CompoundInput } from 'utils/lib/types/api/order-prescription.types';
import { PrescriptionQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { describe, expect, it, vi } from 'vitest';
import {
  compoundLineOf,
  emptyPrescriptionLine,
  PrescriptionLine,
  prescriptionLineToOrder,
  prescriptionLineToQuickPick,
  quickPickProductMissing,
  suggestedQuickPickName,
  withCompound,
} from '../../src/features/visits/in-person/components/erx/prescriptionLines';
import { PrescriptionSentences } from '../../src/features/visits/in-person/components/erx/PrescriptionSentences';
import { withListedQuickPick } from '../../src/features/visits/in-person/components/erx/prescriptionSuggestions';

vi.mock('../../src/features/visits/shared/hooks/useErxSearch', () => ({
  useSearchMedications: () => ({ data: [], isFetching: false, isError: false }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { resourceType: 'Encounter', id: 'encounter-1', status: 'in-progress' } }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehr: undefined }) }));
vi.mock('../../src/hooks/useEvolveUser', () => ({ default: () => undefined }));
vi.mock('../../src/features/admin/patient-education/useIcd10SearchInput', () => ({
  useIcd10SearchInput: () => ({ inputValue: '', setInputValue: () => undefined, options: [], isFetching: false }),
}));

// Test compounds: the NDCs and RxCUIs are made up.
const PAIN_CREAM: CompoundInput = {
  description: 'Ketoprofen / gabapentin cream',
  dosageForm: 'Cream',
  ingredients: [
    { description: 'Ketoprofen Powder', ndc: '00000000001', rxcui: '1001', strength: { value: 10, unit: '%' } },
    { description: 'Gabapentin Powder', ndc: '00000000002', amount: { value: 6, unit: 'Gram' } },
    { description: 'Compounding cream', typedNotControlled: true, base: true },
  ],
};
const PAIN_CREAM_PICK: PrescriptionQuickPickData = {
  id: 'qp-cream',
  name: 'Pain cream',
  compound: PAIN_CREAM,
  quantityValue: 60,
  quantityUnit: 'Gram',
  daysSupply: 30,
  numberOfRefills: 1,
  patientInstructions: 'Apply to the affected area three times daily.',
  noteToPharmacy: 'Dispense in a pump',
};
const CONTEXT = {
  patientId: 'patient-1',
  practitionerId: 'practitioner-1',
  encounterId: 'encounter-1',
  pharmacy: { ncpdpId: '0002026', npi: '1234567893', name: 'Sample Pharmacy One', phone: '5125559999', address: '' },
};

const compoundLine = (compound: CompoundInput): PrescriptionLine => ({
  ...withCompound(emptyPrescriptionLine(), {}),
  compound: compoundLineOf(compound),
});

let latest: PrescriptionLine | undefined;
const Harness = ({
  initial,
  quickPicks = [],
  onSaveQuickPick,
}: {
  initial: PrescriptionLine;
  quickPicks?: PrescriptionQuickPickData[];
  onSaveQuickPick?: () => void;
}): JSX.Element => {
  const [line, setLine] = useState(initial);
  latest = line;
  return (
    <PrescriptionSentences
      line={line}
      index={0}
      onChange={setLine}
      quickPicks={quickPicks}
      // As the order form does it.
      onQuickPick={(quickPick) => setLine((current) => withListedQuickPick(current, quickPick))}
      onSaveQuickPick={onSaveQuickPick}
      visitDiagnoses={[]}
      errors={[]}
      readOnly={false}
    />
  );
};

describe('Compound quick picks', () => {
  it('are found in the medication menu by their name, the compound’s or an ingredient’s', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} quickPicks={[PAIN_CREAM_PICK]} />);
    await user.click(screen.getByRole('button', { name: /^medication/ }));
    const field = screen.getByRole('combobox', { name: 'Medication' });
    for (const typed of ['pain', 'ketoprofen /', 'gabapentin powder', 'compounding']) {
      await user.clear(field);
      await user.type(field, typed);
      expect(screen.getByRole('option', { name: 'Pain cream' })).toBeInTheDocument();
    }
    await user.clear(field);
    await user.type(field, 'lidocaine');
    expect(screen.queryByRole('option', { name: 'Pain cream' })).not.toBeInTheDocument();
  });

  it('fill the whole compound line when picked, and send the compound they saved', async () => {
    const user = userEvent.setup();
    render(<Harness initial={emptyPrescriptionLine()} quickPicks={[PAIN_CREAM_PICK]} />);
    await user.click(screen.getByRole('button', { name: /^medication/ }));
    await user.click(screen.getByRole('option', { name: 'Pain cream' }));
    expect(screen.getByRole('textbox', { name: 'compound name' })).toHaveValue('Ketoprofen / gabapentin cream');
    expect(screen.getByRole('button', { name: 'form: cream' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ingredient 1: Ketoprofen Powder' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'ingredient 1 amount' })).toHaveValue(10);
    expect(screen.getByRole('button', { name: 'ingredient 1 unit: %' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ingredient 2: Gabapentin Powder' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ingredient 2 unit: grams' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ingredient 3: Compounding cream' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'This is not a controlled substance' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue(
      'Apply to the affected area three times daily.'
    );
    expect(latest).toMatchObject({ quantityValue: '60', quantityUnit: 'Gram', daysSupply: '30', numberOfRefills: '1' });

    const order = prescriptionLineToOrder(latest!, CONTEXT);
    // Worked out from the 60 g total: 10% is 6 g, and the base fills the rest.
    expect(order).toMatchObject({ medicationDescription: PAIN_CREAM.description, substitutionAllowed: false });
    expect(order.compound).toEqual({
      dosageForm: 'Cream',
      ingredients: [
        {
          description: 'Ketoprofen Powder',
          ndc: '00000000001',
          strength: { value: '10', unit: 'Percentage' },
          quantityValue: 6,
          quantityUnit: 'Gram',
        },
        { description: 'Gabapentin Powder', ndc: '00000000002', quantityValue: 6, quantityUnit: 'Gram' },
        { description: 'Compounding cream', quantityValue: 48, quantityUnit: 'Gram' },
      ],
    });
    expect(order).toMatchObject({ noteToPharmacy: 'Dispense in a pump', pharmacyId: '0002026' });
    expect(order).not.toHaveProperty('ndc');
  });

  it('are saved from a compound line: its compound and directions, no product, substitution or pharmacy', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    const line = {
      ...compoundLine(PAIN_CREAM),
      patientInstructions: 'Apply twice daily.',
      quantityValue: '30',
      quantityUnit: 'Gram' as const,
      numberOfRefills: '2',
    };
    render(<Harness initial={line} onSaveQuickPick={onSave} />);
    await user.click(screen.getByRole('button', { name: 'Save as quick pick' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(suggestedQuickPickName(line)).toBe('Ketoprofen / gabapentin cream');
    expect(quickPickProductMissing(line)).toBeUndefined();
    expect(prescriptionLineToQuickPick(line, ' Pain cream ')).toEqual({
      name: 'Pain cream',
      compound: PAIN_CREAM,
      quantityValue: 30,
      quantityUnit: 'Gram',
      numberOfRefills: 2,
      patientInstructions: 'Apply twice daily.',
    });
    // One that couldn't be sent says why.
    expect(quickPickProductMissing({ ...line, compound: { ...line.compound!, name: '' } })).toBe(
      'Enter the compound name'
    );
    expect(quickPickProductMissing({ ...line, compound: { ...line.compound!, dosageForm: '' } })).toBe(
      'Pick the dosage form'
    );
  });
});

describe('Turning a compound back into a prescription', () => {
  it('clears the compound and its directions, keeping the refills and note', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          ...compoundLine(PAIN_CREAM),
          patientInstructions: 'Apply twice daily.',
          numberOfRefills: '2',
          noteToPharmacy: 'Call when ready',
        }}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Remove compound' }));
    expect(screen.queryByRole('textbox', { name: 'compound name' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'medication (empty)' })).toBeInTheDocument();
    expect(latest?.compound).toBeUndefined();
    expect(latest).toMatchObject({
      medication: null,
      patientInstructions: '',
      numberOfRefills: '2',
      noteToPharmacy: 'Call when ready',
    });
  });
});
