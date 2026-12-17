import { MedicationRequest } from 'fhir/r4b';
import { PRESCRIPTION_ERX_PHARMACY_ID_URL, PRESCRIPTION_ERX_PHARMACY_URL } from 'utils/lib/fhir/constants';
import { describe, expect, it } from 'vitest';
import { makePrescribedMedicationDTO } from '../../src/shared/chart-data';

const medicationRequest = (extension: MedicationRequest['extension']): MedicationRequest => ({
  resourceType: 'MedicationRequest',
  status: 'active',
  intent: 'order',
  subject: { reference: 'Patient/patient-1' },
  extension,
});

describe("a prescription's pharmacy", () => {
  it('reads the NCPDP ID of the pharmacy a Surescripts prescription went to', () => {
    const dto = makePrescribedMedicationDTO(
      medicationRequest([
        {
          url: PRESCRIPTION_ERX_PHARMACY_URL,
          extension: [
            { url: 'id', valueString: '0904981' },
            { url: 'npi', valueString: '1234567893' },
            { url: 'name', valueString: 'GIANT PHARMACY 2376' },
            { url: 'phone', valueString: '2322380181' },
          ],
        },
      ])
    );
    expect(dto.pharmacyNcpdpId).toBe('0904981');
    expect(dto.pharmacyId).toBeUndefined();
  });

  it('keeps the legacy eRx pharmacy ID apart from the NCPDP ID', () => {
    const dto = makePrescribedMedicationDTO(
      medicationRequest([{ url: PRESCRIPTION_ERX_PHARMACY_ID_URL, valueInteger: 12345 }])
    );
    expect(dto.pharmacyId).toBe('12345');
    expect(dto.pharmacyNcpdpId).toBeUndefined();
  });
});
