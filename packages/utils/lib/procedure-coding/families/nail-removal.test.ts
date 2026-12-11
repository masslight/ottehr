import { describe, expect, it } from 'vitest';
import { formatStructuredFacts } from '../format';
import { PROCEDURE_NAMES } from '../procedure-names';
import { nailSentence } from './nail-removal';

describe('nail removal note sentences', () => {
  it('writes the ticket example word for word', () => {
    expect(
      nailSentence({
        extent: 'partial – lateral border',
        digit: 'great toe',
        side: 'left',
        matrix: 'destroyed chemically (phenol)',
        applications: 3,
        secondsPerApplication: 30,
      })
    ).toBe(
      'Partial – lateral border removal of the great toe nail (left); matrix destroyed chemically (phenol), 3 × 30 s.'
    );
  });

  it('leaves out what has not been answered and appends nail bed findings as plain text', () => {
    expect(nailSentence({})).toBe('Removal of the nail.');
    expect(nailSentence({ digit: 'thumb', side: 'right' })).toBe('Removal of the thumb nail (right).');
    expect(nailSentence({ extent: 'complete', digit: 'thumb', side: 'right', matrix: 'left intact' })).toBe(
      'Complete removal of the thumb nail (right); matrix left intact.'
    );
    expect(
      nailSentence({ digit: 'thumb', matrix: 'excised surgically', nailBedFindings: '<b>granulation</b> tissue' })
    ).toBe('Removal of the thumb nail; matrix excised surgically. Nail bed: <b>granulation</b> tissue.');
  });

  it('puts one sentence per nail in the saved-procedure summary instead of labelled fields', () => {
    const text = formatStructuredFacts(
      {
        nails: [
          { extent: 'complete', digit: 'great toe', side: 'left', matrix: 'left intact' },
          { extent: 'complete', digit: '2nd toe', side: 'left', matrix: 'excised surgically' },
        ],
      },
      PROCEDURE_NAMES['nail-removal'][0]
    );
    expect(text.split('\n')).toEqual([
      'Complete removal of the great toe nail (left); matrix left intact.',
      'Complete removal of the 2nd toe nail (left); matrix excised surgically.',
    ]);
  });
});
