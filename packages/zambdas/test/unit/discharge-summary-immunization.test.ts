// The discharge summary lists the vaccines given at the visit, worded as the progress note words them.
import { Appointment, Encounter, Patient } from 'fhir/r4b';
import { GetChartDataResponse } from 'utils/lib/types/api/chart-data/get-chart-data.types';
import { medicationApplianceRoutes } from 'utils/lib/types/api/medication-administration.types';
import { ImmunizationOrder } from 'utils/lib/types/data/immunization/types';
import { describe, expect, it, vi } from 'vitest';
import { composeDischargeSummaryData, dischargeSummaryRenderConfig } from '../../src/shared/pdf/discharge-summary-pdf';
import {
  DischargeSummaryData,
  DischargeSummaryInput,
  PdfAssets,
  PdfClient,
  PdfStyles,
} from '../../src/shared/pdf/types';

const timezone = 'America/New_York';

const order = (
  id: string,
  status: string,
  vaccine: string,
  administeredDateTime?: string,
  location = 'Left deltoid'
): ImmunizationOrder => ({
  id,
  status,
  encounterId: 'encounter-1',
  details: {
    medication: { id: '115', name: vaccine },
    dose: '0.5',
    units: 'mL',
    orderedProvider: { id: 'practitioner-1', name: 'Jane Doe' },
    orderedDateTime: '2026-11-14T18:00:00.000Z',
    route: medicationApplianceRoutes.INTRAMUSCULAR.code,
    location: { name: location, code: '16217701000119102' },
  },
  ...(administeredDateTime
    ? {
        administrationDetails: {
          lot: 'L1',
          expDate: '2027-01-01',
          mvx: 'SKB',
          cvx: '115',
          ndc: '58160-0842-11',
          administeredProvider: { id: 'practitioner-2', name: 'Sam Nurse' },
          administeredDateTime,
        },
      }
    : {}),
});

const input = (immunizationOrders: ImmunizationOrder[]): DischargeSummaryInput => ({
  allChartData: {
    chartData: { patientId: 'patient-1' } as GetChartDataResponse,
    additionalChartData: { patientId: 'patient-1' } as GetChartDataResponse,
    immunizationOrders,
  },
  appointmentPackage: {
    appointment: {
      resourceType: 'Appointment',
      id: 'appointment-1',
      status: 'fulfilled',
      start: '2026-11-14T17:30:00.000Z',
      participant: [],
    } as Appointment,
    encounter: {
      resourceType: 'Encounter',
      id: 'encounter-1',
      status: 'finished',
      class: { code: 'AMB' },
    } as Encounter,
    patient: { resourceType: 'Patient', id: 'patient-1', name: [{ given: ['Ann'], family: 'Lee' }] } as Patient,
    timezone,
    listResources: [],
  },
  upcomingFollowUps: [],
});

const tdapGiven = order('order-1', 'administered', 'Tdap', '2026-11-14T18:31:00.000Z');
const fluPartly = order('order-2', 'administered-partly', 'Influenza', '2026-11-14T18:40:00.000Z', 'Right deltoid');

describe('discharge summary immunization section', () => {
  it('lists the vaccines given at the visit in order, as the progress note words them, in the practice time zone', () => {
    const data = composeDischargeSummaryData(input([tdapGiven, fluPartly]));

    expect(data.immunizationOrders?.immunizationOrders).toEqual([
      'Tdap - 0.5 mL / Intramuscular route - Left deltoid\n11/14/2026 01:31 PM',
      'Influenza - 0.5 mL / Intramuscular route - Right deltoid\n11/14/2026 01:40 PM',
    ]);
  });

  it('leaves out orders that are pending, not administered or cancelled', () => {
    const data = composeDischargeSummaryData(
      input([
        order('order-3', 'pending', 'MMR'),
        tdapGiven,
        order('order-4', 'administered-not', 'Hep B'),
        order('order-5', 'cancelled', 'Varicella', '2026-11-14T18:35:00.000Z'),
      ])
    );

    expect(data.immunizationOrders?.immunizationOrders).toEqual([
      'Tdap - 0.5 mL / Intramuscular route - Left deltoid\n11/14/2026 01:31 PM',
    ]);
  });

  const immunizationSection = dischargeSummaryRenderConfig.sections.find((section) => section.title === 'Immunization');

  it('renders each given vaccine, and is left out when none was given', () => {
    expect(immunizationSection).toBeDefined();
    const section = immunizationSection!;
    const drawText = vi.fn();
    const client = { drawText, drawSeparatedLine: vi.fn() } as unknown as PdfClient;
    const styles = {
      textStyles: { regular: {} },
      lineStyles: { separator: {} },
    } as unknown as PdfStyles;

    const given = composeDischargeSummaryData(input([tdapGiven, fluPartly]));
    const sectionData = section.dataSelector(given);
    expect(sectionData).toBeDefined();
    expect(section.shouldRender?.(sectionData!, given)).toBe(true);
    section.render(client, sectionData!, styles, {} as PdfAssets);
    expect(drawText.mock.calls.map((call) => call[0])).toEqual([
      'Tdap - 0.5 mL / Intramuscular route - Left deltoid\n11/14/2026 01:31 PM',
      'Influenza - 0.5 mL / Intramuscular route - Right deltoid\n11/14/2026 01:40 PM',
    ]);

    for (const orders of [[], [order('order-3', 'pending', 'MMR')]]) {
      const none: DischargeSummaryData = composeDischargeSummaryData(input(orders));
      const noneSection = section.dataSelector(none);
      expect(noneSection && section.shouldRender?.(noneSection, none)).toBeFalsy();
    }
  });

  it('comes after the DME orders section and before the patient instructions section', () => {
    const titles = dischargeSummaryRenderConfig.sections.map((section) =>
      typeof section.title === 'string' ? section.title : undefined
    );
    const immunization = titles.indexOf('Immunization');
    expect(immunization).toBeGreaterThan(-1);
    expect(titles.indexOf('Durable Medical Equipment')).toBe(immunization - 1);
    expect(titles.indexOf('Patient Instructions')).toBe(immunization + 1);
  });
});
