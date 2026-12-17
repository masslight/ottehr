import { PrescribedMedicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { describe, expect, test } from 'vitest';
import { composeErxMedications } from '../../src/shared/pdf/sections/discharge-summary/erxMedications';
import { composePrescriptions } from '../../src/shared/pdf/sections/visit-note/prescriptions';

const prescription = (name: string, status: PrescribedMedicationDTO['status']): PrescribedMedicationDTO => ({
  resourceId: `${name}-id`,
  name,
  instructions: `Take ${name} daily`,
  status,
  added: '2026-12-01T15:00:00.000Z',
});

const allChartData = (prescribedMedications: PrescribedMedicationDTO[]): never =>
  ({ chartData: {}, additionalChartData: { prescribedMedications } }) as never;

const mixed = [
  prescription('Amoxicillin 500 mg', 'active'),
  prescription('Ibuprofen 600 mg', 'cancelled'),
  prescription('Prednisone 10 mg', 'stopped'),
  prescription('Cetirizine 10 mg', 'entered-in-error'),
  prescription('Azithromycin 250 mg', 'completed'),
];

describe('visit note prescriptions section', () => {
  test('omits cancelled, stopped and entered-in-error prescriptions', () => {
    const { pharmacyGroups } = composePrescriptions({ allChartData: allChartData(mixed) });

    expect(pharmacyGroups.flatMap((group) => group.prescriptions)).toEqual([
      'Amoxicillin 500 mg',
      'Azithromycin 250 mg',
    ]);
  });

  test('has nothing to render when every prescription was cancelled', () => {
    const { pharmacyGroups } = composePrescriptions({
      allChartData: allChartData([prescription('Ibuprofen 600 mg', 'cancelled')]),
    });

    expect(pharmacyGroups).toEqual([]);
  });
});

describe('discharge summary eRx section', () => {
  const appointmentPackage = { timezone: 'America/New_York' } as never;

  test('omits cancelled, stopped and entered-in-error prescriptions', () => {
    const { pharmacyGroups } = composeErxMedications({ allChartData: allChartData(mixed), appointmentPackage });

    expect(pharmacyGroups.flatMap((group) => group.medications.map((medication) => medication.name))).toEqual([
      'Amoxicillin 500 mg',
      'Azithromycin 250 mg',
    ]);
  });

  test('has nothing to render when every prescription was cancelled', () => {
    const { pharmacyGroups } = composeErxMedications({
      allChartData: allChartData([prescription('Ibuprofen 600 mg', 'cancelled')]),
      appointmentPackage,
    });

    expect(pharmacyGroups).toEqual([]);
  });
});
