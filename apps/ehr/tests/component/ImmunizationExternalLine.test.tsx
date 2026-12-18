// The order screen's external line: "[vaccine] administered externally on [date given] at [where], from [source]".
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { CVX_VACCINES } from 'utils/lib/types/data/immunization/cvx-vaccines.generated';
import { describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import {
  emptyExternalLine,
  ExternalImmunizationLine,
  externalLineDraft,
  externalLineErrors,
  externalLineFrom,
  externalLineToRequest,
  isUntouchedOrderForm,
  orderButtonLabel,
  pickExternalDateGiven,
} from '../../src/features/immunization/components/externalImmunizationLine';
import { ExternalImmunizationSentences } from '../../src/features/immunization/components/ExternalImmunizationSentences';
import { emptyImmunizationForm } from '../../src/features/immunization/components/immunizationForm';

const TDAP = { id: '115', name: 'Tdap' };

const renderLine = (
  line: ExternalImmunizationLine,
  props: Partial<Parameters<typeof ExternalImmunizationSentences>[0]> = {}
): { onChange: ReturnType<typeof vi.fn>; onRemove: ReturnType<typeof vi.fn> } => {
  const onChange = vi.fn();
  const onRemove = vi.fn();
  render(
    <ExternalImmunizationSentences
      line={line}
      index={0}
      onChange={onChange}
      onRemove={onRemove}
      errors={[]}
      readOnly={false}
      {...props}
    />
  );
  return { onChange, onRemove };
};

describe('externally administered immunization line', () => {
  it('reads as a sentence with the vaccine, date given, where and source, and offers the lot as a link', async () => {
    const line = emptyExternalLine();
    const { onChange } = renderLine(line);
    const user = userEvent.setup();

    const externalLine = screen.getByTestId(dataTestIds.orderVaccinePage.externalLine);
    expect(externalLine).toHaveTextContent(/administered externally/);
    expect(externalLine).toHaveTextContent(/on .* at .*, from/);
    expect(within(externalLine).getByTestId(dataTestIds.orderVaccinePage.externalDate)).toBeInTheDocument();
    expect(within(externalLine).getByTestId(dataTestIds.orderVaccinePage.externalPlace)).toBeInTheDocument();
    expect(within(externalLine).getByTestId(dataTestIds.orderVaccinePage.externalSource)).toBeInTheDocument();
    // no order or administration blanks
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.dose)).not.toBeInTheDocument();
    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
    // the vaccine is the only blank the line needs
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.externalVaccine)).toHaveAttribute('data-needed');
    expect(within(externalLine).getByTestId(dataTestIds.orderVaccinePage.externalDate)).not.toHaveAttribute(
      'data-needed'
    );

    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.externalLot)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /\+ lot and manufacturer/ }));
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.externalLot)).toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.externalManufacturer)).toBeInTheDocument();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.externalVaccine));
    await user.type(screen.getByRole('combobox', { name: 'Immunization' }), 'tdap');
    await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name: 'Tdap' }));
    expect(onChange).toHaveBeenCalledWith({ ...line, details: { ...line.details, medication: TDAP } });
  });

  it('offers the complete vaccine list and no quick picks', async () => {
    renderLine(emptyExternalLine());
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.externalVaccine));

    expect(
      within(screen.getByRole('listbox', { name: 'Vaccines' }))
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(CVX_VACCINES.map((vaccine) => vaccine.name));
    expect(screen.queryByRole('listbox', { name: 'Quick picks' })).not.toBeInTheDocument();
  });

  it('the × at the end of the sentence removes the line', async () => {
    const { onRemove, onChange } = renderLine(emptyExternalLine());

    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove external immunization 1' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('picks the source from the CDC list, worded for children and adults', async () => {
    const line = emptyExternalLine();
    const { onChange } = renderLine(line);
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.externalSource));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual([
      'a written record',
      "another provider's records",
      "the patient's or family's recall",
      'another registry',
      'a school record',
      'a birth certificate',
      'a public agency',
    ]);
    await user.click(screen.getByRole('option', { name: 'a school record' }));

    expect(onChange).toHaveBeenCalledWith({ ...line, external: { source: 'school-record' } });
  });

  it('picks the manufacturer from the manufacturers list, saving its name and MVX code', async () => {
    const line: ExternalImmunizationLine = {
      ...emptyExternalLine(),
      administrationDetails: { ...emptyImmunizationForm().administrationDetails, lot: 'X1234' },
    };
    const { onChange } = renderLine(line);
    const user = userEvent.setup();

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.externalManufacturer));
    await user.click(screen.getByRole('option', { name: 'Merck and Co., Inc.' }));

    expect(onChange).toHaveBeenCalledWith({
      ...line,
      details: { ...line.details, manufacturer: 'Merck and Co., Inc.' },
      administrationDetails: { ...line.administrationDetails, mvx: 'MSD' },
    });
  });

  it('shows what is missing once a save was tried', () => {
    renderLine(emptyExternalLine(), { errors: ['Pick the immunization'] });

    expect(screen.getByRole('alert')).toHaveTextContent('Pick the immunization.');
  });

  it('a read-only line can be neither removed nor added to', () => {
    renderLine({ ...emptyExternalLine(), details: { medication: TDAP } }, { readOnly: true });

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.externalLine)).toHaveTextContent(
      /Tdap administered externally/
    );
    expect(screen.queryByRole('button', { name: /Remove external immunization/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\+ lot and manufacturer/ })).not.toBeInTheDocument();
  });
});

describe('external line model', () => {
  it('an order form nothing was written in is untouched; the ordering provider does not count', () => {
    const empty = emptyImmunizationForm();
    expect(isUntouchedOrderForm(empty)).toBe(true);
    expect(isUntouchedOrderForm({ ...empty, details: { orderedProvider: { id: 'p', name: 'Dr' } } })).toBe(true);
    expect(isUntouchedOrderForm({ ...empty, details: { dose: '0.5' } })).toBe(false);
    expect(isUntouchedOrderForm({ ...empty, details: { medication: TDAP } })).toBe(false);
    expect(isUntouchedOrderForm({ ...empty, details: { instructions: 'left arm' } })).toBe(false);
    expect(
      isUntouchedOrderForm({ ...empty, administrationDetails: { ...empty.administrationDetails, lot: 'X1' } })
    ).toBe(false);
    expect(
      isUntouchedOrderForm({
        ...empty,
        administrationDetails: { ...empty.administrationDetails, cptCodes: [{ code: '90471', display: 'Admin' }] },
      })
    ).toBe(false);
    expect(isUntouchedOrderForm({ ...empty, unfinishedDates: { expDate: DateTime.fromISO('0202-01-01') } })).toBe(
      false
    );
  });

  it('needs only the vaccine, and no future or half-typed date', () => {
    const line = emptyExternalLine();
    expect(externalLineErrors(line)).toEqual(['Pick the immunization']);
    expect(
      externalLineErrors({ ...line, details: { medication: TDAP }, external: { dateGiven: '2099-01-01' } })
    ).toEqual(['The date given cannot be in the future']);
    expect(
      externalLineErrors({
        ...line,
        details: { medication: TDAP },
        unfinishedDateGiven: DateTime.fromISO('0202-03-02'),
      })
    ).toEqual(['Finish entering the date given']);
    expect(externalLineErrors({ ...line, details: { medication: TDAP } })).toEqual([]);
  });

  it('a date still being typed is only shown; a finished or cleared one is saved', () => {
    const line: ExternalImmunizationLine = { ...emptyExternalLine(), external: { dateGiven: '2026-03-02' } };

    const typing = pickExternalDateGiven(line, DateTime.fromISO('0202-03-02'));
    expect(typing.external.dateGiven).toBe('2026-03-02');
    expect(typing.unfinishedDateGiven?.year).toBe(202);
    expect(pickExternalDateGiven(line, DateTime.invalid('typing')).unfinishedDateGiven?.isValid).toBe(false);

    const finished = pickExternalDateGiven(typing, DateTime.fromISO('2025-03-02'));
    expect(finished.external.dateGiven).toBe('2025-03-02');
    expect(finished.unfinishedDateGiven).toBeUndefined();

    const cleared = pickExternalDateGiven(typing, null);
    expect(cleared.external.dateGiven).toBeUndefined();
    expect(cleared.unfinishedDateGiven).toBeUndefined();
  });

  it('the save button counts the order and the external doses', () => {
    const order = emptyImmunizationForm();
    const external = emptyExternalLine();
    expect(orderButtonLabel([order])).toBe('Order Immunization');
    expect(orderButtonLabel([order, external])).toBe('Order Immunization · Record 1 External');
    expect(orderButtonLabel([order, external, external])).toBe('Order Immunization · Record 2 External');
    expect(orderButtonLabel([external])).toBe('Record 1 External');
  });

  it('sends only the dose: vaccine with its CVX code, lot and manufacturer, when, where and from what source', () => {
    const line: ExternalImmunizationLine = {
      ...emptyExternalLine(),
      details: { medication: TDAP, manufacturer: 'Sanofi Pasteur', orderedProvider: { id: 'p', name: 'Dr' } },
      administrationDetails: { lot: 'L1', mvx: 'PMC', ndc: '', expDate: '', cptCodes: [], visGiven: false },
      external: { dateGiven: '2026-03-02', place: 'Mercy Pediatrics', source: 'written-record' },
    };
    expect(externalLineToRequest(line, 'enc-1')).toEqual({
      encounterId: 'enc-1',
      vaccine: TDAP,
      cvx: '115',
      mvx: 'PMC',
      manufacturer: 'Sanofi Pasteur',
      lot: 'L1',
      dateGiven: '2026-03-02',
      place: 'Mercy Pediatrics',
      source: 'written-record',
    });
    // nothing but the vaccine when nothing else is known
    expect(externalLineToRequest({ ...emptyExternalLine(), details: { medication: TDAP } }, 'enc-1')).toEqual({
      encounterId: 'enc-1',
      vaccine: TDAP,
      cvx: '115',
    });
  });

  it('the draft keeps a line without its key or a half-typed date, and a restored line gets a key of its own', () => {
    const line: ExternalImmunizationLine = {
      ...emptyExternalLine(),
      details: { medication: TDAP },
      external: { place: 'Mercy Pediatrics' },
      unfinishedDateGiven: DateTime.fromISO('0202-03-02'),
    };
    const draft = externalLineDraft(line);
    expect(draft).toEqual({
      details: { medication: TDAP },
      administrationDetails: line.administrationDetails,
      external: { place: 'Mercy Pediatrics' },
    });

    const restored = externalLineFrom(JSON.parse(JSON.stringify(draft)));
    expect(restored).toMatchObject(draft);
    expect(restored.key).not.toBe(line.key);
    expect(restored.unfinishedDateGiven).toBeUndefined();
  });
});
