import { PrescribedMedicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { PrescriptionOrderMetadata } from 'utils/lib/types/api/erx.types';
import { COMPOUND_DOSAGE_FORMS } from 'utils/lib/types/api/order-prescription.types';
import {
  applyPrescriptionQuickPick,
  emptyPrescriptionLine,
  isQuantityUnit,
  PrescriptionLine,
  withPrescriptionMetadata,
} from './prescriptionLines';
import { prescriptionRefills } from './prescriptionStatus';

/**
 * The prescription the order form starts with to send a sent one again: the original prescription's, since the
 * provider writes the whole prescription again. A compound is held as it was sent. The original's directions blanks
 * (`metadata`) fill the form again; its stored details go with them, so the sentence reads as it did. A compound's
 * directions are typed, with no blanks.
 */
export const refillLine = (
  prescription: PrescribedMedicationDTO,
  metadata?: PrescriptionOrderMetadata
): PrescriptionLine => {
  const order = prescription.order ?? {};
  const { compound } = order;
  const blanks = metadata && !compound ? metadata : undefined;
  const line = applyPrescriptionQuickPick(emptyPrescriptionLine(), {
    name: '',
    ...(compound
      ? {
          compound: {
            description: compound.description ?? prescription.name ?? '',
            dosageForm: COMPOUND_DOSAGE_FORMS.find((form) => form === compound.dosageForm),
            ingredients: compound.ingredients,
          },
        }
      : {
          ndc: order.ndc,
          medicationDescription: order.medicationDescription ?? prescription.name,
          substitutionAllowed: order.substitutionAllowed,
          ...blanks?.product,
        }),
    quantityValue: order.quantityValue,
    quantityUnit: isQuantityUnit(order.quantityUnit) ? order.quantityUnit : undefined,
    daysSupply: order.daysSupply,
    numberOfRefills: prescriptionRefills(prescription),
    patientInstructions: prescription.instructions,
    noteToPharmacy: order.noteToPharmacy,
    diagnosis: order.diagnosisCode
      ? { code: order.diagnosisCode, display: order.diagnosisDescription ?? order.diagnosisCode }
      : undefined,
  });
  const started = { ...line, quickPicked: null };
  // With the blanks, the directions are ours as sent.
  return blanks
    ? withPrescriptionMetadata({ ...started, patientInstructions: prescription.instructions ?? '' }, blanks)
    : started;
};
