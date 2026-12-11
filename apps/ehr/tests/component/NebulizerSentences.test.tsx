import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { suggestedCodes } from 'utils/lib/procedure-coding/cpt';
import { suggestCode } from 'utils/lib/procedure-coding/evaluate';
import { nebulizerFamily } from 'utils/lib/procedure-coding/families/nebulizer';
import { resolveFamilyFacts } from 'utils/lib/procedure-coding/family-support';
import { readRows, StructuredFacts } from 'utils/lib/procedure-coding/structured-fields';
import { describe, expect, it } from 'vitest';
import {
  InhalationOrder,
  NebulizerSentences,
} from '../../src/features/visits/in-person/components/procedures/narrative/NebulizerSentences';

const ORDERS: InhalationOrder[] = [
  {
    id: 'order-albuterol',
    medication: 'Albuterol 2.5 mg',
    status: 'given by Nurse Joy, Administered',
    given: true,
    cptCodes: [{ code: 'J7613', units: 1 }],
  },
  {
    id: 'order-duoneb',
    medication: 'Ipratropium 0.5 mg / albuterol 3 mg',
    status: 'Pending',
    given: false,
    cptCodes: [{ code: 'J7620', units: 1 }],
  },
];

const latest: { facts?: StructuredFacts } = {};

function Form({
  orders = ORDERS,
  initial = {},
  readOnly = false,
}: {
  orders?: InhalationOrder[];
  initial?: StructuredFacts;
  readOnly?: boolean;
}): ReactElement {
  const [value, setValue] = useState<StructuredFacts>(
    resolveFamilyFacts(nebulizerFamily, { structuredFacts: initial })
  );
  latest.facts = value;
  return (
    <MemoryRouter>
      <NebulizerSentences
        family={nebulizerFamily}
        value={value}
        onChange={setValue}
        readOnly={readOnly}
        orders={orders}
        orderMedicationUrl="/in-person/appt-1/in-house-medication/order/new"
      />
    </MemoryRouter>
  );
}

const codes = (): string[] =>
  suggestedCodes(
    suggestCode({
      procedureType: nebulizerFamily.procedureNames[0],
      structuredFacts: latest.facts,
      diagnoses: [{ code: 'J45.901', display: 'J45.901' }],
    })
  ).map((line) => `${line.code}${line.modifiers?.length ? `-${line.modifiers.join('-')}` : ''}`);

describe('nebulizer treatment sentences', () => {
  it('opens with the before, one treatment, after and device-teaching sentences and no reassessment', () => {
    render(<Form />);
    expect(screen.getByText(/^Before treatment:/)).toBeInTheDocument();
    expect(screen.getByText(/^Treatment 1:/)).toBeInTheDocument();
    expect(screen.getByText(/^After treatment:/)).toBeInTheDocument();
    expect(screen.getByText(/^Device teaching:/)).toBeInTheDocument();
    expect(screen.queryByText(/^Reassessment:/)).not.toBeInTheDocument();
    // "Continuous treatment over one hour" is no longer asked.
    expect(screen.queryByText(/Continuous treatment over one hour/)).not.toBeInTheDocument();
    // The before/after findings the codes need are cued; HR is optional.
    expect(screen.getAllByRole('spinbutton', { name: /spo2 \(%\)/i })).toHaveLength(2);
    expect(screen.getByRole('spinbutton', { name: 'before treatment: spo2 (%)' })).toHaveAttribute(
      'data-needed',
      'true'
    );
    expect(screen.getByRole('spinbutton', { name: 'before treatment: hr (bpm)' })).not.toHaveAttribute('data-needed');
    expect(screen.getByRole('button', { name: 'Add another treatment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add reassessment' })).toBeInTheDocument();
  });

  it('links a treatment to an inhalation order, copies its medication, and offers each order once', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByRole('button', { name: 'medication (empty)' }));
    const list = screen.getByRole('listbox', { name: 'Medication order' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['Albuterol 2.5 mggiven by Nurse Joy, Administered', 'Ipratropium 0.5 mg / albuterol 3 mgPending']);
    await user.click(within(list).getByRole('option', { name: /Albuterol 2.5 mg/ }));
    expect(readRows(latest.facts ?? {}, 'treatments')[0]).toMatchObject({
      medicationOrderId: 'order-albuterol',
      medication: 'Albuterol 2.5 mg',
    });
    expect(screen.getByRole('button', { name: 'medication: Albuterol 2.5 mg' })).toBeInTheDocument();
    // The reassess instruction follows the linked medication.
    expect(screen.getByTestId('nebulizer-reassess-instruction')).toHaveTextContent(/^Post-procedure: Reassess lungs\./);

    await user.click(screen.getByRole('button', { name: 'Add another treatment' }));
    await user.click(screen.getAllByRole('button', { name: 'medication (empty)' })[0]);
    const second = screen.getByRole('listbox', { name: 'Medication order' });
    expect(
      within(second)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['Ipratropium 0.5 mg / albuterol 3 mgPending']);
    await user.click(within(second).getByRole('option'));
    expect(readRows(latest.facts ?? {}, 'treatments').map((row) => row.medicationOrderId)).toEqual([
      'order-albuterol',
      'order-duoneb',
    ]);
    // An order that is not marked as given is a reminder, not a block.
    expect(screen.getByTestId('nebulizer-reminders')).toHaveTextContent(
      "Treatment 2: the medication order isn't marked as Administered."
    );
    await user.click(screen.getByRole('button', { name: 'Remove Treatment 2' }));
    expect(readRows(latest.facts ?? {}, 'treatments')).toHaveLength(1);
  });

  it('says there is no inhalation order and links to Order Medication', async () => {
    const user = userEvent.setup();
    render(<Form orders={[]} />);
    await user.click(screen.getByRole('button', { name: 'medication (empty)' }));
    expect(screen.getByText(/No inhalation order on this visit\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Order Medication' })).toHaveAttribute(
      'href',
      '/in-person/appt-1/in-house-medication/order/new'
    );
  });

  it('documents a full treatment and the engine suggests 94640 from the sentences', async () => {
    const user = userEvent.setup();
    render(
      <Form
        initial={{
          treatments: [
            { medicationOrderId: 'order-albuterol', medication: 'Albuterol 2.5 mg', start: '19:05', stop: '19:15' },
          ],
        }}
      />
    );
    await user.type(screen.getByRole('spinbutton', { name: 'before treatment: spo2 (%)' }), '91');
    await user.click(screen.getAllByRole('button', { name: 'breath sounds (empty)' })[0]);
    await user.click(screen.getByRole('checkbox', { name: 'expiratory wheezes' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getAllByRole('button', { name: 'work of breathing (empty)' })[0]);
    await user.click(screen.getByRole('option', { name: 'moderately increased (retractions)' }));
    await user.click(screen.getByRole('button', { name: 'device (empty)' }));
    await user.click(screen.getByRole('option', { name: 'mask' }));
    expect(codes()).toEqual([]);

    await user.type(screen.getByRole('spinbutton', { name: 'after treatment: spo2 (%)' }), '96');
    await user.click(screen.getByRole('button', { name: 'breath sounds (empty)' }));
    await user.click(screen.getByRole('checkbox', { name: 'clear' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'work of breathing (empty)' }));
    await user.click(screen.getByRole('option', { name: 'normal' }));
    await user.click(screen.getByRole('button', { name: 'response (empty)' }));
    await user.click(screen.getByRole('option', { name: 'improved' }));
    expect(latest.facts).toMatchObject({
      beforeSpo2: 91,
      beforeBreathSounds: ['expiratory wheezes'],
      beforeWorkOfBreathing: 'moderately increased (retractions)',
      afterSpo2: 96,
      afterBreathSounds: ['clear'],
      afterWorkOfBreathing: 'normal',
      response: 'improved',
    });
    expect(codes()).toEqual(['94640']);

    // Oxygen flow appears only once SpO2 was measured on oxygen; peak flow only after "+ peak flow".
    expect(screen.queryByRole('spinbutton', { name: 'before treatment: oxygen flow (l/min)' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'measured on: room air' })[0]);
    await user.click(screen.getByRole('option', { name: 'oxygen' }));
    await user.type(screen.getByRole('spinbutton', { name: 'before treatment: oxygen flow (l/min)' }), '2');
    expect(screen.queryByRole('spinbutton', { name: 'before treatment: peak flow (l/min)' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: '+ peak flow (empty)' })[0]);
    await user.type(screen.getByRole('spinbutton', { name: 'before treatment: peak flow (l/min)' }), '250');
    expect(latest.facts).toMatchObject({ beforeOxygen: 'oxygen', beforeO2Flow: 2, beforePeakFlow: 250 });
  });

  it('adds a reassessment between the treatments and the after-treatment findings', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByRole('button', { name: 'Add reassessment' }));
    expect(screen.getByText(/^Reassessment:/)).toBeInTheDocument();
    expect(screen.getAllByRole('spinbutton', { name: /spo2 \(%\)/i })).toHaveLength(3);
    await user.type(screen.getByRole('spinbutton', { name: 'spo2 (%)' }), '93');
    await user.click(screen.getAllByRole('button', { name: 'breath sounds (empty)' })[1]);
    await user.click(screen.getByRole('checkbox', { name: 'crackles' }));
    await user.click(screen.getByRole('checkbox', { name: 'rhonchi' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(readRows(latest.facts ?? {}, 'reassessments')[0]).toMatchObject({
      spo2: 93,
      breathSounds: ['crackles', 'rhonchi'],
    });
    await user.click(screen.getByRole('button', { name: 'Remove Reassessment 1' }));
    expect(screen.queryByText(/^Reassessment:/)).not.toBeInTheDocument();
  });

  it('flags treatment times that overlap or end before they start, without blocking', () => {
    render(
      <Form
        initial={{
          treatments: [
            { medication: 'Albuterol 2.5 mg', start: '19:00', stop: '18:50' },
            { medication: 'Albuterol 2.5 mg', start: '19:00', stop: '19:15' },
            { medication: 'Albuterol 2.5 mg', start: '19:10', stop: '19:25' },
          ],
        }}
      />
    );
    const reminders = screen.getByTestId('nebulizer-reminders');
    expect(reminders).toHaveTextContent('Treatment 1 ends before it starts.');
    expect(reminders).toHaveTextContent('Treatments 2 and 3 overlap.');
    expect(reminders).toHaveTextContent('You can still save; this is a reminder, not a block.');
  });

  it('shows a previously saved "over one hour" answer and reads as plain text when read-only', () => {
    render(
      <Form
        readOnly
        initial={{
          overHour: true,
          beforeSpo2: 91,
          treatments: [{ medication: 'Albuterol 2.5 mg', device: 'mask', start: '19:05', stop: '19:15' }],
        }}
      />
    );
    expect(screen.getByText(/Continuous treatment over one hour:/)).toBeInTheDocument();
    expect(screen.getByText('yes')).toBeInTheDocument();
    expect(screen.getByText('Albuterol 2.5 mg')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add/ })).not.toBeInTheDocument();
    expect(screen.queryByText('+ peak flow')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nebulizer-reminders')).not.toBeInTheDocument();
  });
});
