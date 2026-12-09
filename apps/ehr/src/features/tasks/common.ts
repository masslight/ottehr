import { Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getFullName } from 'utils/lib/fhir/patient';
import { DME_TASK } from 'utils/lib/types/api/dme.types';
import { REFERRAL_TASK } from 'utils/lib/types/api/referrals/referrals.types';
import { IN_HOUSE_LAB_TASK } from 'utils/lib/types/data/in-house/in-house.constants';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import {
  ERX_TASK,
  FAX_TASK,
  MANUAL_TASK,
  PATIENT_REQUEST_TASK,
  RADIOLOGY_TASK,
} from 'utils/lib/types/data/tasks/types';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { useDmeOrders } from '../dme/dme.queries';
import { usePatientLabOrders } from '../external-labs/components/labs-orders/usePatientLabOrders';
import { useInHouseLabOrders } from '../in-house-labs/components/orders/useInHouseLabOrders';
import { useGetNursingOrders } from '../nursing-orders/components/orders/useNursingOrders';
import { usePatientRadiologyOrders } from '../radiology/components/usePatientRadiologyOrders';
import { useGetImmunizationOrders } from '../visits/in-person/hooks/useImmunization';
import { useChartData } from '../visits/shared/hooks/useChartData';
import { useChartSection } from '../visits/shared/hooks/useChartSection';
import { useGetMedicationOrders } from '../visits/shared/stores/appointment/appointment.queries';

export const TASK_CATEGORY_LABEL: Record<string, string> = {
  [LAB_ORDER_TASK.category]: 'External Lab',
  [IN_HOUSE_LAB_TASK.category]: 'In-house Lab',
  [RADIOLOGY_TASK.category]: 'Radiology',
  [ERX_TASK.category]: 'eRX',
  [DME_TASK.category]: 'DME',
  [MANUAL_TASK.category.dme]: 'DME',
  [MANUAL_TASK.category.externalLab]: 'External Lab',
  [MANUAL_TASK.category.immunization]: 'Immunization',
  [MANUAL_TASK.category.inHouseLab]: 'In-house Lab',
  [MANUAL_TASK.category.inHouseMedications]: 'In-House Medications',
  [MANUAL_TASK.category.nursingOrders]: 'Nursing Orders',
  [MANUAL_TASK.category.patientFollowUp]: 'Patient Follow-up',
  [MANUAL_TASK.category.procedures]: 'Procedures',
  [MANUAL_TASK.category.radiology]: 'Radiology',
  [MANUAL_TASK.category.erx]: 'eRX',
  [MANUAL_TASK.category.charting]: 'Charting',
  [MANUAL_TASK.category.coding]: 'Coding',
  [MANUAL_TASK.category.billing]: 'Billing',
  [FAX_TASK.category]: 'Fax',
  [REFERRAL_TASK.category]: 'Referrals',
  [PATIENT_REQUEST_TASK.category]: 'Patient Request',
  [MANUAL_TASK.category.other]: 'Other',
};

export interface Order {
  id: string;
  label: string;
}

export function useInHouseLabOrdersOptions(
  encounterId: string,
  refreshKey?: number
): {
  inHouseLabOrdersLoading: boolean;
  inHouseLabOrdersOptions: Order[];
} {
  const { labOrders, loading } = useInHouseLabOrders({
    searchBy: {
      field: 'encounterId',
      value: encounterId,
    },
    refreshKey,
  });
  return {
    inHouseLabOrdersLoading: loading,
    inHouseLabOrdersOptions: labOrders.map((order) => {
      return {
        id: order.serviceRequestId,
        label: order.testItemName,
      };
    }),
  };
}

export function useExternalLabOrdersOptions(
  encounterId: string,
  refreshKey?: number
): {
  externalLabOrdersLoading: boolean;
  externalLabOrdersOptions: Order[];
} {
  const { groupedLabOrdersForChartTable, loading } = usePatientLabOrders({
    searchBy: {
      field: 'encounterId',
      value: encounterId,
    },
    refreshKey,
  });
  return {
    externalLabOrdersLoading: loading,
    externalLabOrdersOptions: [
      ...Object.values(groupedLabOrdersForChartTable?.hasResults ?? {}),
      ...Object.values(groupedLabOrdersForChartTable?.pendingActionOrResults ?? {}),
    ]
      .flatMap((orderBundle) => orderBundle.orders)
      .map((order) => {
        return {
          id: 'drCentricResultType' in order ? order.resultsDetails?.[0].diagnosticReportId : order.serviceRequestId,
          label: order.testItem,
        };
      }),
  };
}

export function useNursingOrdersOptions(
  encounterId: string,
  refreshKey?: number
): {
  nursingOrdersLoading: boolean;
  nursingOrdersOptions: Order[];
} {
  const { nursingOrders, loading } = useGetNursingOrders({
    searchBy: { field: 'encounterId', value: encounterId },
    refreshKey,
  });
  return {
    nursingOrdersLoading: loading,
    nursingOrdersOptions: nursingOrders.map((order) => {
      return {
        id: order.serviceRequestId,
        label: order.note,
      };
    }),
  };
}

export function useRadiologyOrdersOptions(
  encounterId: string,
  refreshKey?: number
): {
  radiologyOrdersLoading: boolean;
  radiologyOrdersOptions: Order[];
} {
  const { orders, loading } = usePatientRadiologyOrders({
    encounterIds: encounterId,
    refreshKey,
  });
  return {
    radiologyOrdersLoading: loading,
    radiologyOrdersOptions: orders.map((order) => {
      return {
        id: order.serviceRequestId,
        label: order.studyType,
      };
    }),
  };
}

export function useProceduresOptions(encounterId: string): {
  proceduresLoading: boolean;
  proceduresOptions: Order[];
} {
  const { chartData, isLoading } = useChartData({ encounterId });
  return {
    proceduresLoading: isLoading,
    proceduresOptions: (chartData?.procedures ?? []).map((procedure) => {
      return {
        id: procedure.resourceId ?? '',
        label: procedure.procedureType ?? '',
      };
    }),
  };
}

export function useInHouseMedicationsOptions(encounterId: string): {
  inHouseMedicationsLoading: boolean;
  inHouseMedicationsOptions: Order[];
} {
  const { data, isLoading } = useGetMedicationOrders({
    field: 'encounterId',
    value: encounterId,
  });
  return {
    inHouseMedicationsLoading: isLoading,
    inHouseMedicationsOptions: (data?.orders ?? []).map((order) => {
      return {
        id: order.id ?? '',
        label: order.medicationName,
      };
    }),
  };
}

/** A visit's eRx prescriptions, for a patient's refill request (a manual eRx task on one of them). */
export function usePrescriptionsOptions(encounterId: string): {
  prescriptionsLoading: boolean;
  prescriptionsOptions: Order[];
} {
  const { data, isLoading } = useChartSection('plan', { encounterId });
  return {
    prescriptionsLoading: isLoading,
    prescriptionsOptions: (data?.prescribedMedications ?? []).map((prescription) => ({
      id: prescription.resourceId ?? '',
      label: [prescription.name, prescription.sent && DateTime.fromISO(prescription.sent).toFormat('M/d/yyyy')]
        .filter(Boolean)
        .join(' · '),
    })),
  };
}

export function useImmunizationOrdersOptions(encounterId: string): {
  immunizationOrdersLoading: boolean;
  immunizationOrdersOptions: Order[];
} {
  const { data, isLoading } = useGetImmunizationOrders({ encounterIds: encounterId ? [encounterId] : undefined });
  return {
    immunizationOrdersLoading: isLoading,
    immunizationOrdersOptions: (data?.orders ?? [])
      .filter((order) => order.status !== 'cancelled')
      .map((order) => {
        return {
          id: order.id,
          label: order.details.medication.name,
        };
      }),
  };
}

export function useDmeOrdersOptions(encounterId: string): {
  dmeOrdersLoading: boolean;
  dmeOrdersOptions: Order[];
} {
  const { data, isLoading } = useDmeOrders(encounterId);
  return {
    dmeOrdersLoading: isLoading,
    dmeOrdersOptions: (data ?? []).map((order) => {
      return {
        id: order.id,
        label: order.itemName,
      };
    }),
  };
}

export function getPatientLabel(patient: Patient): string {
  const birthDate = formatDateForDisplay(patient.birthDate);
  return getFullName(patient) + (birthDate ? ` (${birthDate})` : '');
}
