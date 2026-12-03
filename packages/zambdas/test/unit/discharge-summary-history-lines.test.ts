import { join } from 'path';
import { PDFPage } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clinicalDocumentAssetPaths, createClinicalDocumentStyles } from '../../src/shared/pdf/clinical-document-theme';
import { renderPdf } from '../../src/shared/pdf/pdf-common';
import { createAllergiesSectionForDischargeSummary } from '../../src/shared/pdf/sections/discharge-summary/allergies';
import { createMedicationsSectionForDischargeSummary } from '../../src/shared/pdf/sections/discharge-summary/currentMedications';
import { AllergiesData, MedicationsData, PdfData } from '../../src/shared/pdf/types';

const fromPackageRoot = (paths: Record<string, string> | undefined): Record<string, string> | undefined =>
  paths && Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, join(__dirname, '..', '..', path)]));

/** Renders the discharge summary's allergies and medications sections and returns every line drawn, trimmed. */
const renderLines = async (data: { allergies: AllergiesData; medications: MedicationsData }): Promise<string[]> => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const drawText = vi.spyOn(PDFPage.prototype, 'drawText');
  await renderPdf(
    data as PdfData & typeof data,
    {
      header: { title: 'DISCHARGE SUMMARY' },
      assetPaths: {
        fonts: fromPackageRoot(clinicalDocumentAssetPaths.fonts),
        icons: fromPackageRoot(clinicalDocumentAssetPaths.icons),
      },
      styleFactory: createClinicalDocumentStyles,
      sections: [createAllergiesSectionForDischargeSummary(), createMedicationsSectionForDischargeSummary()],
    },
    ''
  );
  return drawText.mock.calls.map(([text]) => text.trim());
};

describe('discharge summary allergies and medications lines', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prints the notes alone, without a leading separator, when nothing is on the list', async () => {
    const drawn = await renderLines({
      allergies: { allergies: [], allergiesNotes: ['Reacts to latex gloves'] },
      medications: { medicationsNotes: ['Stopped ibuprofen last week'] },
    });

    expect(drawn).toContain('Reacts to latex gloves');
    expect(drawn).toContain('Stopped ibuprofen last week');
    expect(drawn.filter((text) => text.startsWith(';') || text.startsWith('undefined'))).toEqual([]);
  });

  it('joins the list and its notes on one line', async () => {
    const drawn = await renderLines({
      allergies: { allergies: ['Peanuts', 'Penicillin'], allergiesNotes: ['Reacts to latex gloves'] },
      medications: { medications: ['Ibuprofen'], medicationsNotes: [] },
    });

    expect(drawn).toContain('Peanuts; Penicillin; Reacts to latex gloves');
    expect(drawn).toContain('Ibuprofen');
  });
});
