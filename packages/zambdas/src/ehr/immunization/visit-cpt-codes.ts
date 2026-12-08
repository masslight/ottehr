import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { MedicationAdministration, Procedure } from 'fhir/r4b';
import { getCptBillableUnitsFromCoding } from 'utils/lib/fhir/billing';
import { createReference } from 'utils/lib/fhir/helpers';
import { ImmunizationCptCode } from 'utils/lib/types/data/immunization/types';
import { cptCodeCoding } from './common';

const getCptBillableUnitsForProcedure = (procedure: Procedure): number =>
  getCptBillableUnitsFromCoding(procedure.code?.coding?.[0]) ?? 1;

/**
 * The visit's CPT lines (chart data Procedures, part of this administration) made to follow the order's CPT codes:
 * a code new on the order is added, a code whose count changed gets the new count, and a code taken off the order
 * is removed. Each administration keeps its own lines, so another vaccine's 90460 on the visit is not a reason to skip
 * this one. A failure is logged and reported; the administration itself is already saved.
 */
export async function syncVisitCptCodes(
  oystehr: Oystehr,
  medicationAdministration: MedicationAdministration,
  cptCodes: ImmunizationCptCode[]
): Promise<void> {
  const encounterId = medicationAdministration.context?.reference?.replace('Encounter/', '');
  const patientId = medicationAdministration.subject?.reference?.replace('Patient/', '');
  if (!encounterId || !patientId || !medicationAdministration.id) return;
  try {
    const existingProcedures = (
      await oystehr.fhir.search<Procedure>({
        resourceType: 'Procedure',
        params: [
          { name: 'part-of', value: `MedicationAdministration/${medicationAdministration.id}` },
          { name: '_tag', value: 'cpt-code' },
        ],
      })
    ).unbundle();
    const changedCodes: string[] = [];
    for (const cptCode of cptCodes) {
      const coding = cptCodeCoding(cptCode);
      const existing = existingProcedures.find((p) => p.code?.coding?.[0]?.code === cptCode.code);
      if (!existing) {
        await oystehr.fhir.create<Procedure>({
          resourceType: 'Procedure',
          subject: { reference: `Patient/${patientId}` },
          encounter: { reference: `Encounter/${encounterId}` },
          partOf: [createReference(medicationAdministration)],
          status: 'completed',
          code: { coding: [coding] },
          meta: {
            tag: [{ code: 'cpt-code', system: 'https://fhir.zapehr.com/r4/StructureDefinitions/cpt-code' }],
          },
        });
        changedCodes.push(cptCode.code);
      } else if (getCptBillableUnitsForProcedure(existing) !== (cptCode.billableUnits ?? 1)) {
        // re-administered with a different count: the line keeps its id, the claim gets the new quantity
        await oystehr.fhir.update<Procedure>({ ...existing, code: { coding: [coding] } });
        changedCodes.push(`${cptCode.code} ×${cptCode.billableUnits ?? 1}`);
      }
    }
    // re-administered without a code: its line goes, as cancelling the order deletes them
    for (const procedure of existingProcedures) {
      const code = procedure.code?.coding?.[0]?.code;
      if (!procedure.id || cptCodes.some((cpt) => cpt.code === code)) continue;
      await oystehr.fhir.delete({ resourceType: 'Procedure', id: procedure.id });
      changedCodes.push(`-${code}`);
    }
    if (changedCodes.length > 0) {
      console.log('Changed CPT codes in chart data:', changedCodes.join(', '));
    }
  } catch (e) {
    console.error('Failed to update CPT codes in chart data:', e);
    captureException(e);
  }
}
