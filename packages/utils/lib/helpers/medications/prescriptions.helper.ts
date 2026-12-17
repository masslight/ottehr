import { PrescribedMedicationDTO } from '../../types/api/chart-data/chart-data.types';

const CANCELLED_PRESCRIPTION_STATUSES = new Set<PrescribedMedicationDTO['status']>([
  'cancelled',
  'entered-in-error',
  'stopped',
]);

export const excludeCancelledPrescriptions = (
  prescriptions: PrescribedMedicationDTO[] | undefined
): PrescribedMedicationDTO[] =>
  (prescriptions ?? []).filter((prescription) => !CANCELLED_PRESCRIPTION_STATUSES.has(prescription.status));
