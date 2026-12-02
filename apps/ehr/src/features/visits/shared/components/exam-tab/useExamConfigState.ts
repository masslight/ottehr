import type { ExamItemConfig } from 'config-types/config/examination';
import { useMemo } from 'react';
import { collectKnownExamFields } from 'utils/lib/config-helpers/exam-observations';
import { encounterHasLegacyExamVersion } from 'utils/lib/fhir/encounter';
import { isAppointmentLocked } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { useShallow } from 'zustand/react/shallow';
import { useAppointmentData } from '../../stores/appointment/appointment.store';
import { useExamObservationsStore } from '../../stores/appointment/exam-observations.store';

interface ExamConfigState {
  unmatchedExamFields: string[];
  displayExamMigrationWarning: boolean;
  hasIncompatibleExamConfig: boolean;
}

export function useExamConfigState(config: ExamItemConfig): ExamConfigState {
  const { appointment, encounter } = useAppointmentData();

  const knownFields = useMemo(() => collectKnownExamFields(config), [config]);

  // Subscribes to the unmatched fields alone, compared item by item: ExamBody reads this, and
  // subscribed to the whole store it re-rendered the entire exam table on every save.
  const unmatchedExamFields = useExamObservationsStore(
    useShallow((examObservations) =>
      Object.keys(examObservations).filter(
        (field) => examObservations[field]?.value === true && !knownFields.has(field)
      )
    )
  );

  const displayExamMigrationWarning = unmatchedExamFields.length > 0;

  const hasIncompatibleExamConfig = useMemo(() => {
    const telemedAppt = isTelemedAppointment(appointment);
    const legacyExamVersion = encounterHasLegacyExamVersion(encounter);

    const appointmentLocked = appointment ? isAppointmentLocked(appointment) : false;

    return telemedAppt && legacyExamVersion && appointmentLocked;
  }, [appointment, encounter]);

  return {
    unmatchedExamFields,
    displayExamMigrationWarning,
    hasIncompatibleExamConfig,
  };
}
