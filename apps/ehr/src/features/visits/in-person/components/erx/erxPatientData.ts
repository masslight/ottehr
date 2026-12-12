import { VitalFieldNames } from 'utils/lib/types/api/chart-data/chart-data.constants';
import { PrescriptionAllergy, PrescriptionVitals } from 'utils/lib/types/api/order-prescription.types';
import { useGetAllPatientVitals } from '../../../shared/components/vitals/hooks/useGetVitals';
import { useVisitNote } from '../../../shared/hooks/useVisitNote';
import { useAppointmentData } from '../../../shared/stores/appointment/appointment.store';
import { prescriptionAllergies, prescriptionVitals } from './prescriptionLines';

/** A height or weight as the vitals keep it (cm, kg), with when it was recorded, ISO. */
interface Vital {
  value: number;
  takenAt?: string;
}

/** The most recent observation with a value; a refused weight has none. */
const latestVital = (observations: { value?: number; lastUpdated?: string }[] | undefined): Vital | undefined => {
  const latest = observations
    ?.filter((obs) => typeof obs.value === 'number')
    .sort((a, b) => (b.lastUpdated ?? '').localeCompare(a.lastUpdated ?? ''))[0];
  return latest?.value === undefined ? undefined : { value: latest.value, takenAt: latest.lastUpdated };
};

/** What an order sends about the patient beyond the chart's own fields, and whether it's ready to send. */
export interface ErxPatientData {
  /** The patient's latest height and weight from any visit, as the order sends them. */
  vitals?: PrescriptionVitals;
  /** Whether the height and weight are still loading, or couldn't load, so Patient Info never says there are none
   * before it knows. */
  vitalsLoad?: 'loading' | 'failed';
  /** The active allergies, as the side column's Allergies list reads them (the same query, so nothing is fetched
   * twice). */
  allergies?: PrescriptionAllergy[];
  /** Sending waits while the allergies, height or weight load or refresh, so none goes out as if the patient had
   * none, or as it was before a change. */
  loading: boolean;
  /** What couldn't load, said above Send. Sending is blocked: an order without them would read as a patient with no
   * allergies, height or weight. */
  failed?: string;
}

/** The visit page's patient data for an order: the latest height and weight from any visit (the vitals endpoint the
 * Vitals page uses) and the active allergies. */
export const useErxPatientData = (): ErxPatientData => {
  const { encounter } = useAppointmentData();
  const note = useVisitNote({});
  const vitals = useGetAllPatientVitals(encounter?.id);

  const latest = (field: VitalFieldNames.VitalWeight | VitalFieldNames.VitalHeight): Vital | undefined =>
    latestVital(vitals.data?.[field]);
  const height = latest(VitalFieldNames.VitalHeight);
  const weight = latest(VitalFieldNames.VitalWeight);

  const vitalsFailed = vitals.isError && !vitals.data;
  const failed = [!!note.error && 'allergies', vitals.isError && 'vitals'].filter(Boolean);

  return {
    vitals: prescriptionVitals(
      height && { cm: height.value, takenAt: height.takenAt },
      weight && { kg: weight.value, takenAt: weight.takenAt }
    ),
    vitalsLoad: vitals.isLoading ? 'loading' : vitalsFailed ? 'failed' : undefined,
    allergies: prescriptionAllergies(note.data?.history.allergies),
    loading: note.isFetching || vitals.isFetching,
    failed: failed.length ? `Couldn't load ${failed.join(' and ')}. Reload the page to send.` : undefined,
  };
};
