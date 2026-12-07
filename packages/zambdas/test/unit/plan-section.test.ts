import { Encounter } from 'fhir/r4b';
import { CODE_SYSTEM_ACT_CODE_V3 } from 'utils/lib/helpers/rcm/constants';
import { NOTE_TYPE, NoteDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { describe, expect, it, vi } from 'vitest';
import { composePlanData, createPlanSection } from '../../src/shared/pdf/sections/visit-note/plan';
import { PdfAssets, PdfClient, PdfStyles, PlanData } from '../../src/shared/pdf/types';
import { AllChartData, FullAppointmentResourcePackage } from '../../src/shared/pdf/visit-details-pdf/types';

const makeAppointmentPackage = (timezone: string): FullAppointmentResourcePackage =>
  ({ timezone }) as FullAppointmentResourcePackage;

const makeEncounter = (id: string): Encounter => ({
  resourceType: 'Encounter',
  id,
  status: 'finished',
  class: { system: CODE_SYSTEM_ACT_CODE_V3, code: 'AMB' },
});

const makeAddendum = (overrides: Partial<NoteDTO> = {}): NoteDTO => ({
  type: NOTE_TYPE.ADDENDUM,
  text: 'Late lab review',
  authorId: 'prac-1',
  authorName: 'Dr. Smith',
  patientId: 'pat-1',
  encounterId: 'enc-1',
  lastUpdated: '2026-05-21T10:00:01.000Z',
  resourceId: 'comm-1',
  ...overrides,
});

const makeAllChartData = (notes: NoteDTO[] = []): AllChartData => ({
  chartData: { patientId: 'pat-1' } as AllChartData['chartData'],
  additionalChartData: { patientId: 'pat-1', notes } as AllChartData['additionalChartData'],
});

describe('composePlanData — addendum mapping', () => {
  it('marks an addendum as edited when the server flagged it as edited', () => {
    const plan = composePlanData({
      allChartData: makeAllChartData([makeAddendum({ edited: true, lastUpdated: '2026-05-21T10:05:00.000Z' })]),
      encounter: makeEncounter('enc-1'),
      appointmentPackage: makeAppointmentPackage('UTC'),
    });
    expect(plan.addendumNotes).toHaveLength(1);
    expect(plan.addendumNotes?.[0].edited).toBe(true);
    expect(plan.addendumNotes?.[0].deleted).toBe(false);
    // Edited notes display lastUpdated (the edit time), matching the EHR's NoteEntity rendering;
    // the composer pre-formats the timestamp in the appointment timezone (UTC here).
    expect(plan.addendumNotes?.[0].timestamp).toBe('05/21/2026 10:05 AM');
  });

  it('marks a soft-deleted addendum as deleted (NOT edited)', () => {
    const plan = composePlanData({
      allChartData: makeAllChartData([
        // Soft delete also bumps the server's `edited` flag (sent vs lastUpdated diverged), but
        // `deleted` must override it so the PDF renders the tombstone instead of "(edited)".
        makeAddendum({ deleted: true, edited: true, lastUpdated: '2026-05-21T15:48:00.000Z' }),
      ]),
      encounter: makeEncounter('enc-1'),
    });
    expect(plan.addendumNotes).toHaveLength(1);
    expect(plan.addendumNotes?.[0].deleted).toBe(true);
    // A deleted note must never be flagged as edited (the tombstone replaces the edited marker).
    expect(plan.addendumNotes?.[0].edited).toBe(false);
  });

  it('passes a fresh addendum through as neither edited nor deleted', () => {
    const plan = composePlanData({
      allChartData: makeAllChartData([makeAddendum()]),
      encounter: makeEncounter('enc-1'),
    });
    expect(plan.addendumNotes?.[0].edited).toBe(false);
    expect(plan.addendumNotes?.[0].deleted).toBe(false);
  });

  it('drops addendum notes from other encounters (follow-up PDF must not show the parent visit addendum notes)', () => {
    const followUpEncounter = makeEncounter('enc-followup');
    const plan = composePlanData({
      allChartData: makeAllChartData([
        makeAddendum({ resourceId: 'comm-parent', encounterId: 'enc-parent', text: 'Parent visit addendum' }),
        makeAddendum({ resourceId: 'comm-followup', encounterId: 'enc-followup', text: 'Follow-up addendum' }),
      ]),
      encounter: followUpEncounter,
    });
    expect(plan.addendumNotes).toHaveLength(1);
    expect(plan.addendumNotes?.[0].text).toBe('Follow-up addendum');
  });

  it('keeps all addendum notes when no encounter is provided (back-compat with callers that omit it)', () => {
    const plan = composePlanData({
      allChartData: makeAllChartData([
        makeAddendum({ encounterId: 'enc-1' }),
        makeAddendum({ encounterId: 'enc-2', resourceId: 'comm-2' }),
      ]),
    });
    expect(plan.addendumNotes).toHaveLength(2);
  });
});

describe('createPlanSection', () => {
  const styles = {
    textStyles: { regularText: {}, blockSubHeader: {} },
    lineStyles: { separator: {} },
  } as unknown as PdfStyles;

  const renderPlan = (plan: PlanData): string[] => {
    const drawn: string[] = [];
    const client = {
      drawText: vi.fn((text: string) => drawn.push(text)),
      newLine: vi.fn(),
      drawSeparatedLine: vi.fn(() => drawn.push('<separator>')),
      getTextDimensions: vi.fn().mockReturnValue({ height: 10, width: 100 }),
      getY: vi.fn().mockReturnValue(700),
      addNewPage: vi.fn(),
    } as unknown as PdfClient;
    createPlanSection<{ plan?: PlanData }>().render(client, plan, styles, {} as PdfAssets);
    return drawn;
  };

  it('ends the Addendum block with a separator, like the blocks before it', () => {
    const drawn = renderPlan({
      disposition: { header: '', text: '', labService: '', virusTest: '' },
      workSchoolExcuse: ['There was a work note generated'],
      addendumNotes: [{ text: 'Late lab review', authorName: 'Dr. Smith', timestamp: '05/21/2026 10:00 AM' }],
    });

    expect(drawn).toEqual([
      'School / Work Excuse',
      'There was a work note generated',
      '<separator>',
      'Addendum',
      'Late lab review',
      '05/21/2026 10:00 AM by Dr. Smith',
      '<separator>',
    ]);
  });

  it('ends an Addendum-only plan with a separator, also after a deleted entry', () => {
    const drawn = renderPlan({
      disposition: { header: '', text: '', labService: '', virusTest: '' },
      addendumNote: 'Legacy addendum',
      addendumNotes: [{ text: '', authorName: 'Dr. Smith', timestamp: '05/21/2026 10:00 AM', deleted: true }],
    });

    expect(drawn).toEqual([
      'Addendum',
      'Legacy addendum',
      '05/21/2026 10:00 AM Dr. Smith deleted the note',
      '<separator>',
    ]);
  });
});
