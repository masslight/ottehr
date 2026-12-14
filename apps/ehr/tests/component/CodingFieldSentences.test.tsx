import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement, useState } from 'react';
import { suggestedCodes } from 'utils/lib/procedure-coding/cpt';
import { suggestCode } from 'utils/lib/procedure-coding/evaluate';
import { ekgFamily } from 'utils/lib/procedure-coding/families/ekg';
import { foreignBodyFamily } from 'utils/lib/procedure-coding/families/foreign-body';
import { lacerationFamily } from 'utils/lib/procedure-coding/families/laceration';
import { nailRemovalFamily } from 'utils/lib/procedure-coding/families/nail-removal';
import { nebulizerFamily } from 'utils/lib/procedure-coding/families/nebulizer';
import { resolveFamilyFacts } from 'utils/lib/procedure-coding/family-support';
import { ProcedureFamilyModel } from 'utils/lib/procedure-coding/model.types';
import { readRows, StructuredFacts } from 'utils/lib/procedure-coding/structured-fields';
import { describe, expect, it, vi } from 'vitest';
import { ProcedureFamilySentences } from '../../src/features/visits/in-person/components/procedures/narrative/CodingFieldSentences';

const latest: { facts?: StructuredFacts } = {};

function Form({ family, readOnly = false }: { family: ProcedureFamilyModel; readOnly?: boolean }): ReactElement {
  const [value, setValue] = useState<StructuredFacts>(resolveFamilyFacts(family, {}));
  latest.facts = value;
  return <ProcedureFamilySentences family={family} value={value} onChange={setValue} readOnly={readOnly} />;
}

describe('coding field sentences', () => {
  it('writes each wound as a sentence, adds and removes wounds', async () => {
    const user = userEvent.setup();
    render(<Form family={lacerationFamily} />);
    expect(screen.getAllByRole('spinbutton', { name: 'length (cm)' })).toHaveLength(1);
    expect(screen.getByText(/repair of a/)).toBeInTheDocument();
    expect(screen.getByText(/sutures\/staples\)/)).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'suture/staple count' })).toHaveAttribute(
      'placeholder',
      'suture/staple count'
    );
    expect(screen.getByRole('textbox', { name: 'closure material' })).toHaveAttribute('placeholder', 'material');
    expect(screen.getByRole('textbox', { name: 'closure material' })).not.toHaveAttribute('data-needed');
    expect(screen.getByRole('spinbutton', { name: 'suture/staple count' })).not.toHaveAttribute('data-needed');

    await user.click(screen.getByRole('button', { name: 'Add another wound' }));
    expect(screen.getAllByRole('spinbutton', { name: 'length (cm)' })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Remove Wound 2' }));
    expect(screen.getAllByRole('spinbutton', { name: 'length (cm)' })).toHaveLength(1);
  });

  it('stores picks and details on the wound row with the family keys', async () => {
    const user = userEvent.setup();
    render(<Form family={lacerationFamily} />);
    await user.click(screen.getByRole('button', { name: 'repair type (empty)' }));
    await user.click(screen.getByRole('option', { name: 'layered' }));
    await user.type(screen.getByRole('spinbutton', { name: 'length (cm)' }), '3.5');
    await user.click(screen.getByRole('button', { name: '+ details (empty)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Wound-edge debridement' }));
    // Irrigation is a details answer like the rest, not a blank in the sentence.
    await user.click(screen.getByRole('checkbox', { name: 'Irrigation performed' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));

    const wound = readRows(latest.facts ?? {}, 'wounds')[0];
    expect(wound).toMatchObject({ closure: 'layered', length: 3.5, edgeDebridement: true, irrigation: true });
    expect(screen.queryByText(/Irrigation:/)).not.toBeInTheDocument();
    expect(screen.getByText(/Details:/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^\+ details: wound-edge debridement and irrigation performed/i })
    ).toBeInTheDocument();
  });

  it('renders any other family generically, with checkboxes as yes/no and hidden fields left out', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Form family={ekgFamily} />);
    expect(screen.getByText(/Component furnished:/)).toBeInTheDocument();
    // "Repeat clinician" only applies to a second same-day recording.
    expect(screen.queryByText(/Repeat clinician/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ details (empty)' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ecg integral.*: no/i })).toBeInTheDocument();
    unmount();

    render(<Form family={nebulizerFamily} />);
    await user.click(screen.getByRole('button', { name: /continuous treatment over one hour: no/i }));
    await user.click(screen.getByRole('option', { name: 'yes' }));
    expect(latest.facts?.overHour).toBe(true);
  });

  it('enforces numeric bounds in generic fields and leaves other measurements unbounded', async () => {
    const user = userEvent.setup();
    render(<Form family={ekgFamily} />);
    const axis = screen.getByRole('spinbutton', { name: 'axis (°)' });
    expect(axis).toHaveAttribute('inputmode', 'text');

    for (const [value, valid] of [
      [181, false],
      [-181, false],
      [180, true],
      [-180, true],
    ] as const) {
      await user.clear(axis);
      await user.type(axis, String(value));
      expect(axis).toHaveValue(value);
      if (valid) expect(axis).toBeValid();
      else expect(axis).toBeInvalid();
    }

    const rate = screen.getByRole('spinbutton', { name: 'rate (bpm)' });
    expect(rate).toHaveAttribute('inputmode', 'decimal');
    await user.type(rate, '200');
    expect(rate).toBeValid();
    expect(rate).not.toHaveAttribute('max');
  });

  it('marks laterality only for locations that need it for coding', async () => {
    const user = userEvent.setup();
    render(<Form family={foreignBodyFamily} />);
    await user.click(screen.getByRole('button', { name: 'foreign body location (empty)' }));
    await user.click(screen.getByRole('option', { name: 'nose' }));
    expect(screen.getByRole('button', { name: 'side (empty)' })).not.toHaveAttribute('data-needed');
    await user.click(screen.getByRole('button', { name: 'foreign body location: nose' }));
    await user.click(screen.getByRole('option', { name: 'cornea' }));
    expect(screen.getByRole('button', { name: 'side (empty)' })).toHaveAttribute('data-needed', 'true');
  });

  it('offers staples as a repair type in alphabetical order and keeps the staple count', async () => {
    const user = userEvent.setup();
    render(<Form family={lacerationFamily} />);
    await user.click(screen.getByRole('button', { name: 'repair type (empty)' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'adhesive only',
      'layered',
      'open',
      'single layer',
      'staples',
      'strips only',
    ]);
    await user.click(screen.getByRole('option', { name: 'staples' }));
    await user.type(screen.getByRole('spinbutton', { name: 'suture/staple count' }), '6');
    expect(readRows(latest.facts ?? {}, 'wounds')[0]).toMatchObject({ closure: 'staples', sutureCount: 6 });
  });

  it.each(['adhesive only', 'open', 'strips only'])(
    'clears the suture count for %s closures and keeps the material',
    async (closure) => {
      const user = userEvent.setup();
      render(<Form family={lacerationFamily} />);
      await user.type(screen.getByRole('spinbutton', { name: 'suture/staple count' }), '4');
      await user.type(screen.getByRole('textbox', { name: 'closure material' }), 'Retained material');
      await user.click(screen.getByRole('button', { name: 'repair type (empty)' }));
      await user.click(screen.getByRole('option', { name: closure }));
      expect(screen.queryByText(/sutures\/staples/)).not.toBeInTheDocument();
      expect(screen.queryByRole('spinbutton', { name: 'suture/staple count' })).not.toBeInTheDocument();
      const wound = readRows(latest.facts ?? {}, 'wounds')[0];
      expect(wound).toMatchObject({ closure, material: 'Retained material' });
      expect(wound.sutureCount).toBeUndefined();
      if (closure === 'open') {
        expect(
          screen.getByRole('textbox', { name: 'closure material' }).closest('.MuiTypography-root')
        ).toHaveTextContent('Closure material:');
        expect(screen.queryByText(/closed with/)).not.toBeInTheDocument();
        expect(screen.getByText(/Wound left/)).toBeInTheDocument();
      }
      await user.click(screen.getByRole('button', { name: `repair type: ${closure}` }));
      await user.click(screen.getByRole('option', { name: 'layered' }));
      expect(screen.getByRole('spinbutton', { name: 'suture/staple count' })).toHaveValue(null);
      expect(screen.getByRole('textbox', { name: 'closure material' })).toHaveValue('Retained material');
    }
  );

  it.each([
    ['layered', true],
    ['staples', true],
    ['open', false],
    ['strips only', false],
  ])('marks the length as needed for a %s closure: %s', async (closure, needed) => {
    const user = userEvent.setup();
    render(<Form family={lacerationFamily} />);
    await user.click(screen.getByRole('button', { name: 'repair type (empty)' }));
    await user.click(screen.getByRole('option', { name: closure }));
    const length = screen.getByRole('spinbutton', { name: 'length (cm)' });
    if (needed) expect(length).toHaveAttribute('data-needed', 'true');
    else expect(length).not.toHaveAttribute('data-needed');
  });

  it('lets an open wound material be edited and cleared without losing other wound answers', async () => {
    const user = userEvent.setup();
    render(<Form family={lacerationFamily} />);
    await user.type(screen.getByRole('textbox', { name: 'closure material' }), 'Nylon');
    await user.type(screen.getByRole('spinbutton', { name: 'length (cm)' }), '3.5');
    await user.click(screen.getByRole('button', { name: 'repair type (empty)' }));
    await user.click(screen.getByRole('option', { name: 'open' }));
    await user.clear(screen.getByRole('textbox', { name: 'closure material' }));
    const wound = readRows(latest.facts ?? {}, 'wounds')[0];
    expect(wound).toMatchObject({ closure: 'open', length: 3.5 });
    expect(wound.material).toBeUndefined();
  });

  it('shows a saved open wound material in read-only details', () => {
    const value = resolveFamilyFacts(lacerationFamily, {
      structuredFacts: { wounds: [{ closure: 'open', material: 'Nylon' }] },
    });
    render(<ProcedureFamilySentences family={lacerationFamily} value={value} onChange={vi.fn()} readOnly />);
    expect(screen.getByText('Nylon')).toBeInTheDocument();
    expect(screen.getByText('Nylon').closest('.MuiTypography-root')).toHaveTextContent('Closure material: Nylon');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/closed with/)).not.toBeInTheDocument();
  });

  it('shows sentences as plain text on read-only surfaces, without an empty count', () => {
    render(<Form family={lacerationFamily} readOnly />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.getByText(/repair of a/)).toBeInTheDocument();
    expect(screen.queryByText(/sutures\/staples/)).not.toBeInTheDocument();
  });
});

describe('nail removal sentences', () => {
  const pick = async (user: ReturnType<typeof userEvent.setup>, blank: string, option: string): Promise<void> => {
    await user.click(screen.getByRole('button', { name: blank }));
    await user.click(screen.getByRole('option', { name: option }));
  };

  /** The sentence as a reader sees it: the word joiners that keep punctuation with its blank are not text. */
  const sentenceText = (node: HTMLElement): string =>
    (node.closest('.MuiTypography-root')?.textContent ?? '').replace(/⁠/g, '').replace(/\s+/g, ' ').trim();

  it('opens with one nail sentence whose four blanks are needed, in the order the form lists them', async () => {
    const user = userEvent.setup();
    render(<Form family={nailRemovalFamily} />);
    expect(sentenceText(screen.getByText(/removal of the/))).toBe(
      'extent removal of the digit nail (side); matrix treatment. + details'
    );
    for (const blank of ['extent (empty)', 'digit (empty)', 'side (empty)', 'treatment (empty)'])
      expect(screen.getByRole('button', { name: blank })).toHaveAttribute('data-needed', 'true');

    await user.click(screen.getByRole('button', { name: 'extent (empty)' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'partial – medial border',
      'partial – lateral border',
      'partial – both borders',
      'complete',
    ]);
    await user.click(screen.getByRole('option', { name: 'complete' }));
    await user.click(screen.getByRole('button', { name: 'digit (empty)' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'thumb',
      'index finger',
      'middle finger',
      'ring finger',
      'little finger',
      'great toe',
      '2nd toe',
      '3rd toe',
      '4th toe',
      '5th toe',
    ]);
    await user.click(screen.getByRole('option', { name: 'great toe' }));
    await pick(user, 'side (empty)', 'left');
    await pick(user, 'treatment (empty)', 'left intact');
    expect(readRows(latest.facts ?? {}, 'nails')).toEqual([
      { extent: 'complete', digit: 'great toe', side: 'left', matrix: 'left intact' },
    ]);
    expect(screen.getByRole('button', { name: 'extent: complete' })).not.toHaveAttribute('data-needed');
    expect(
      suggestedCodes(
        suggestCode({ procedureType: nailRemovalFamily.procedureNames[0], structuredFacts: latest.facts })
      ).map((line) => `${line.code}-${line.modifiers?.join('-')}`)
    ).toEqual(['11730-TA']);
  });

  it('adds and removes nails, and keeps each nail its own details', async () => {
    const user = userEvent.setup();
    render(<Form family={nailRemovalFamily} />);
    await user.click(screen.getByRole('button', { name: 'Add another nail' }));
    expect(screen.getAllByRole('button', { name: 'digit (empty)' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: '+ details (empty)' })).toHaveLength(2);

    // Phenol timing shows only after a chemical matrix treatment is picked.
    await user.click(screen.getAllByRole('button', { name: '+ details (empty)' })[1]);
    expect(screen.getByRole('textbox', { name: 'nail bed findings' })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'applications' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'treatment (empty)' })[1]);
    await user.click(screen.getByRole('option', { name: 'destroyed chemically (phenol)' }));
    await user.type(screen.getByRole('spinbutton', { name: 'applications' }), '3');
    await user.type(screen.getByRole('spinbutton', { name: 'seconds per application' }), '30');
    await user.type(screen.getByRole('textbox', { name: 'nail bed findings' }), 'granulation tissue');

    const nails = readRows(latest.facts ?? {}, 'nails');
    expect(nails).toHaveLength(2);
    expect(nails[0]).toEqual({});
    expect(nails[1]).toEqual({
      matrix: 'destroyed chemically (phenol)',
      applications: 3,
      secondsPerApplication: 30,
      nailBedFindings: 'granulation tissue',
    });
    // The first nail's "+ details" is still closed.
    expect(screen.getAllByRole('button', { name: '+ details (empty)' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Remove Nail 1' }));
    expect(readRows(latest.facts ?? {}, 'nails')).toHaveLength(1);
    expect(screen.getByRole('spinbutton', { name: 'applications' })).toHaveValue(3);
    expect(screen.queryByRole('button', { name: '+ details (empty)' })).not.toBeInTheDocument();
  });

  it('reads a saved nail as plain text with its details and no "+ details" control', () => {
    const value = resolveFamilyFacts(nailRemovalFamily, {
      structuredFacts: {
        nails: [
          {
            extent: 'partial – lateral border',
            digit: 'great toe',
            side: 'left',
            matrix: 'destroyed chemically (phenol)',
            applications: 3,
            secondsPerApplication: 30,
          },
          { extent: 'complete', digit: '2nd toe', side: 'left', matrix: 'left intact' },
        ],
      },
    });
    render(<ProcedureFamilySentences family={nailRemovalFamily} value={value} onChange={vi.fn()} readOnly />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('+ details')).not.toBeInTheDocument();
    expect(screen.getAllByText(/removal of the/).map(sentenceText)).toEqual([
      'partial – lateral border removal of the great toe nail (left); matrix destroyed chemically (phenol). Applications: 3; Seconds per application: 30.',
      'complete removal of the 2nd toe nail (left); matrix left intact.',
    ]);
  });
});
