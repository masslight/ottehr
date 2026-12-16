import { ALLERGY_REACTION_UNKNOWN } from 'utils/lib/fhir/allergy-reactions';
import { describe, expect, it, vi } from 'vitest';
import { createAllergiesSectionForDischargeSummary } from '../../src/shared/pdf/sections/discharge-summary/allergies';
import { composeAllergies } from '../../src/shared/pdf/sections/visit-note/allergiesInfo';
import { AllergiesData, PdfClient, PdfStyles } from '../../src/shared/pdf/types';

const allergies = composeAllergies({
  allChartData: {
    chartData: {
      patientId: 'p1',
      allergies: [
        { resourceId: 'a', name: 'Aspirin', current: true, reactions: ['itching', 'hives'] },
        { resourceId: 'b', name: 'Amoxicillin', current: true, reactions: ['swollen lips', 'hives'] },
        { resourceId: 'c', name: 'Penicillin', current: true, reactions: [ALLERGY_REACTION_UNKNOWN] },
        { resourceId: 'd', name: 'Tree Nuts', current: true },
        { resourceId: 'e', name: 'Latex', current: false, reactions: ['rash'] },
        { resourceId: 'f', name: '<script>alert(1)</script>', current: true, reactions: ['<img src=x>'] },
      ],
    },
  },
});

describe('allergy reactions in the visit PDFs', () => {
  it('composes each current allergy as "name (reactions)" for the visit note PDF', () => {
    expect(allergies.allergies).toEqual([
      'Aspirin (hives, itching)',
      'Amoxicillin (hives, swollen lips)',
      'Penicillin (reaction unknown)',
      'Tree Nuts',
      '<script>alert(1)</script> (<img src=x>)',
    ]);
  });

  it('joins them with "; " in the discharge summary, drawn as plain text', () => {
    const drawText = vi.fn();
    const client = { drawText, drawSeparatedLine: vi.fn() } as unknown as PdfClient;
    const styles = { textStyles: { regular: {} }, lineStyles: { separator: {} } } as unknown as PdfStyles;
    createAllergiesSectionForDischargeSummary<{ allergies?: AllergiesData }>().render(
      client,
      { allergies: allergies.allergies?.slice(0, 4) },
      styles,
      {} as never
    );
    expect(drawText).toHaveBeenCalledWith(
      'Aspirin (hives, itching); Amoxicillin (hives, swollen lips); Penicillin (reaction unknown); Tree Nuts',
      {}
    );
  });
});
