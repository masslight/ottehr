import { Box, Typography } from '@mui/material';
import Oystehr, { ErxCheckPrecheckInteractionsResponse } from '@oystehr/sdk';
import { MedicationRequest } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { dataTestIds } from 'src/constants/data-test-ids';
import { MedicationWithTypeDTO } from 'src/features/visits/in-person/hooks/useMedicationHistory';
import { medicationStatusDisplayLabelMap } from 'utils/lib/fhir/medication-administration';
import {
  AllergyInteraction,
  DrugInteraction,
  ExtendedMedicationDataForResponse,
  MedicationData,
  MedicationInteractions,
  MedicationOrderStatusesType,
  UpdateMedicationOrderInput,
} from 'utils/lib/types/api/medication-administration.types';
import { MEDISPAN_DISPENSABLE_DRUG_ID_CODE_SYSTEM } from 'utils/lib/types/constants';
import { isDashed542Ndc, NDC_FORMAT_ERROR_MESSAGE } from 'utils/lib/types/data/billing/billing.constants';
import { getFieldsConfig, MedicationOrderType } from './fieldsConfig';
import { ReasonSelect } from './ReasonSelect';

export const medicationOrderFieldsWithOptions: Partial<keyof ExtendedMedicationDataForResponse>[] = [
  'medicationId',
  'associatedDx',
  'route',
  'units',
  'providerId',
];

// CPT/HCPCS code ranges that typically refer to medications (UI-only heuristic,
// used to warn about medication designation in the billing section)
const LIKELY_MEDICATION_CODE_RANGES: { prefix: string; from: number; to: number }[] = [
  { prefix: 'J', from: 120, to: 8999 }, // J0120 – J8999
  { prefix: 'J', from: 9000, to: 9999 }, // J9000 – J9999
  { prefix: 'Q', from: 35, to: 9999 }, // Q0035 – Q9999
  { prefix: 'C', from: 9000, to: 9901 }, // C9000 – C9901
  { prefix: 'B', from: 4034, to: 9999 }, // B4034 – B9999
  { prefix: 'A', from: 9500, to: 9699 }, // A9500 – A9699
  { prefix: '', from: 90281, to: 90758 }, // 90281 – 90758
];

const LIKELY_MEDICATION_CODES = new Set(['J3490', 'J3590', 'J7999', 'J9999']);

export const isLikelyMedicationCode = (code: string): boolean => {
  const normalized = code.trim().toUpperCase();
  if (LIKELY_MEDICATION_CODES.has(normalized)) return true;
  const match = normalized.match(/^([A-Z]?)(\d{4,5})$/);
  if (!match) return false;
  const [, prefix, digits] = match;
  const num = Number(digits);
  return LIKELY_MEDICATION_CODE_RANGES.some((range) => range.prefix === prefix && num >= range.from && num <= range.to);
};

export type MedicationOrderFieldWithOptionsType = (typeof medicationOrderFieldsWithOptions)[number];

export type InHouseMedicationFieldType = 'text' | 'number' | 'select' | 'datetime' | 'date' | 'autocomplete';

export const getFieldType = (field: keyof MedicationData): InHouseMedicationFieldType => {
  if (field === 'dose') return 'number';
  if (field === 'expDate') return 'date';
  if (field === 'effectiveDateTime') return 'datetime';
  if (field === 'medicationId') return 'autocomplete';
  if (medicationOrderFieldsWithOptions.includes(field)) return 'select';
  return 'text';
};

const isFilledFieldValue = (value: MedicationData[keyof MedicationData] | undefined): boolean => {
  if (value == null) return false;
  if (typeof value === 'object') return true; // location: { code, name }
  return value.toString().trim() !== '';
};

export const validateAllMedicationFields = (
  localValues: Partial<MedicationData>,
  medication: MedicationData | undefined = undefined,
  type: MedicationOrderType,
  setFieldErrors: (errors: Record<string, boolean>) => void
): { isValid: boolean; missingFields: string[] } => {
  // Same lookup as the card's getFieldValue: a field the user touched (incl. cleared to undefined) wins over the
  // saved order, so a cleared field is not validated against the value it had before.
  const getValue = (field: keyof MedicationData): MedicationData[keyof MedicationData] | undefined =>
    field in localValues ? localValues[field] : medication?.[field];

  const currentFieldsConfig = getFieldsConfig(type, getValue('route') as string | undefined);
  const errors: Record<string, boolean> = {};
  const missingFields: string[] = [];

  Object.entries(currentFieldsConfig).forEach(([field, config]) => {
    if (config.isRequired) {
      const isValid = isFilledFieldValue(getValue(field as keyof MedicationData));
      errors[field] = !isValid;
      if (!isValid) {
        missingFields.push(field);
      }
    }
  });

  setFieldErrors(errors);
  return { isValid: missingFields.length === 0, missingFields };
};

export const getNdcError = (
  localValues: Partial<MedicationData>,
  savedMedication: MedicationData | undefined
): string | undefined => {
  const ndc = localValues.ndc?.trim();
  if (!ndc || ndc === savedMedication?.ndc || isDashed542Ndc(ndc)) return undefined;
  return NDC_FORMAT_ERROR_MESSAGE;
};

// this check is used in order-new and order-edit to prevent user from exit page and lose unsaved data
export const isUnsavedMedicationData = (
  savedMedication: ExtendedMedicationDataForResponse | undefined,
  localValues: Partial<MedicationData>,
  selectedStatus: MedicationOrderStatusesType | undefined,
  getMedicationFieldValue: <Field extends keyof MedicationData>(
    medication: MedicationData,
    field: Field,
    type?: string
  ) => MedicationData[Field] | '',
  autoFilledFieldsRef: React.MutableRefObject<Partial<MedicationData>>,
  interactions: MedicationInteractions | undefined
): boolean => {
  if (!savedMedication) {
    return Object.values(localValues).some((value) => value !== '' && value !== undefined);
  }

  return (
    selectedStatus !== savedMedication?.status ||
    JSON.stringify(interactions) !== JSON.stringify(savedMedication.interactions) ||
    Object.entries(localValues).some(([field, value]) => {
      const isAutofilledField = Object.keys(autoFilledFieldsRef.current).includes(field);
      const savedValue = getMedicationFieldValue(savedMedication, field as keyof MedicationData);
      const isChangedField = (value || savedValue) && value !== savedValue;

      // we don't have autofilled fields in the order-edit or order-edit, so we don't have to check them
      return isAutofilledField ? false : isChangedField;
    })
  );
};

export const getSaveButtonText = (
  currentStatus: MedicationOrderStatusesType,
  type: MedicationOrderType,
  selectedStatus: MedicationOrderStatusesType | undefined,
  isUnsavedData: boolean
): string => {
  if ((type === 'dispense' || type === 'dispense-not-administered') && currentStatus === 'pending' && selectedStatus) {
    return `Mark as ${selectedStatus
      .toLocaleLowerCase()
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')}`;
  }
  if (type === 'order-new') {
    return isUnsavedData ? 'Order Medication' : 'Fill Order to Save';
  }
  if (type === 'order-edit' && currentStatus === 'pending') {
    return isUnsavedData ? 'Save' : 'Saved';
  }
  if (type === 'completed-edit') {
    return isUnsavedData ? 'Save Changes' : 'Saved';
  }
  return '';
};

export interface ConfirmSaveModalConfig {
  title: string;
  confirmText: string;
  closeButtonText: string;
  color?: string;
  icon?: React.ReactNode;
  showCloseButton?: boolean;
  showConfirmButton?: boolean;
  ContentComponent?: React.FC<{ showErrors?: boolean }>;
}

export const getConfirmSaveModalConfigs = ({
  patientName,
  medicationName,
  newStatus,
  updateRequestInputRef,
  setIsReasonSelected,
  routeName,
}: {
  patientName: string;
  medicationName: string;
  newStatus: MedicationOrderStatusesType;
  updateRequestInputRef: React.MutableRefObject<UpdateMedicationOrderInput | null>;
  setIsReasonSelected: React.Dispatch<React.SetStateAction<boolean>>;
  routeName: string;
}): Partial<Record<MedicationOrderStatusesType, ConfirmSaveModalConfig>> => {
  const confirmationModalContentJSX = (
    <Box display="flex" flexDirection="column" gap={1}>
      <Typography data-testid={dataTestIds.inHouseMedicationAdministrationConfirmationDialog.patient}>
        <strong>Patient:</strong> {patientName}
      </Typography>
      <Typography data-testid={dataTestIds.inHouseMedicationAdministrationConfirmationDialog.medication}>
        <strong>Medication:</strong> {medicationName} / {updateRequestInputRef.current?.orderData?.dose}{' '}
        {updateRequestInputRef.current?.orderData?.units} / {routeName}
      </Typography>
      <Typography data-testid={dataTestIds.inHouseMedicationAdministrationConfirmationDialog.message}>
        Please confirm that you want to mark this medication order as{' '}
        {<strong>{medicationStatusDisplayLabelMap[newStatus] || newStatus}</strong>}
        {newStatus !== 'administered' ? ' and select the reason.' : '.'}
      </Typography>
    </Box>
  );

  const ReasonSelectField = ({ showErrors }: { showErrors?: boolean }): React.ReactElement => (
    <ReasonSelect
      dataTestId={dataTestIds.inHouseMedicationAdministrationConfirmationDialog.reasonField}
      updateRequestInputRef={updateRequestInputRef}
      setIsReasonSelected={setIsReasonSelected}
      showErrors={showErrors}
    />
  );

  return {
    administered: {
      icon: null,
      color: 'primary.main',
      title: 'Medication administered',
      confirmText: 'Mark as Administered',
      closeButtonText: 'Cancel',
      showCloseButton: true,
      showConfirmButton: true,
      ContentComponent: () => {
        return confirmationModalContentJSX;
      },
    },
    'administered-partly': {
      icon: null,
      color: 'primary.main',
      title: 'Medication partly administered',
      confirmText: 'Mark as Partly Administered',
      closeButtonText: 'Cancel',
      showCloseButton: true,
      showConfirmButton: true,
      ContentComponent: ({ showErrors }) => (
        <>
          {confirmationModalContentJSX}
          <ReasonSelectField showErrors={showErrors} />
        </>
      ),
    },
    'administered-not': {
      icon: null,
      color: 'primary.main',
      title: 'Medication not administered',
      confirmText: 'Mark as Not Administered',
      closeButtonText: 'Cancel',
      showCloseButton: true,
      showConfirmButton: true,
      ContentComponent: ({ showErrors }) => (
        <>
          {confirmationModalContentJSX}
          <ReasonSelectField showErrors={showErrors} />
        </>
      ),
    },
  };
};

export const getInitialAutoFilledFields = (
  medication: ExtendedMedicationDataForResponse | undefined,
  autoFilledFieldsRef: React.MutableRefObject<Partial<MedicationData>>
): Partial<Record<'effectiveDateTime', string>> => {
  const shouldSetDefaultTime = medication?.status === 'pending' && !medication?.effectiveDateTime;

  if (shouldSetDefaultTime) {
    const currentDateTime = DateTime.now().toISO();

    autoFilledFieldsRef.current = {
      effectiveDateTime: currentDateTime,
    };

    return autoFilledFieldsRef.current;
  }

  return {};
};

const SEVERITY_LEVEL_TO_SEVERITY: Record<string, 'high' | 'moderate' | 'low' | undefined> = {
  MinorInteraction: 'low',
  ModerateInteraction: 'moderate',
  MajorInteraction: 'high',
  Unknown: undefined,
};

export const medicationInteractionsFromErxResponse = (
  response: ErxCheckPrecheckInteractionsResponse,
  medicationHistory: MedicationWithTypeDTO[],
  prescriptions: MedicationRequest[]
): MedicationInteractions => {
  const drugInteractions: DrugInteraction[] = (response.medications ?? []).map((medication) => {
    return {
      drugs: (medication.medications ?? []).map((nestedMedication) => ({
        id: nestedMedication.id.toString(),
        name: nestedMedication.name,
      })),
      severity: SEVERITY_LEVEL_TO_SEVERITY[medication.severityLevel],
      message: medication.message,
    };
  });
  drugInteractions.forEach((drugInteraction) => {
    const drugIds = drugInteraction.drugs.map((drug) => drug.id);
    const sourceMedication = medicationHistory.find((medication) => medication.id && drugIds.includes(medication.id));
    const sourcePrescription = prescriptions.find((prescription) => {
      const code = prescription.medicationCodeableConcept?.coding?.find(
        (coding) => coding.system === MEDISPAN_DISPENSABLE_DRUG_ID_CODE_SYSTEM
      )?.code;
      return code && drugIds.includes(code);
    });
    if (sourcePrescription && sourcePrescription.id) {
      drugInteraction.source = {
        reference: 'MedicationRequest/' + sourcePrescription.id,
        display: 'Prescription',
      };
    } else if (
      sourceMedication &&
      sourceMedication.resourceId &&
      sourceMedication?.chartDataField &&
      sourceMedication?.type
    ) {
      let display = sourceMedication.chartDataField === 'medications' ? 'Patient' : 'In-house';
      display +=
        sourceMedication.type === 'scheduled'
          ? ' - Scheduled'
          : sourceMedication.type === 'as-needed'
          ? ' - As needed'
          : sourceMedication.type === 'prescribed-medication'
          ? ' - Prescribed'
          : '';
      if (sourceMedication?.intakeInfo?.date) {
        display += '\nlast taken\n' + DateTime.fromISO(sourceMedication.intakeInfo.date).toFormat('MM/dd/yyyy');
      }
      drugInteraction.source = {
        reference: 'Medication/' + sourceMedication.resourceId,
        display: display,
      };
    }
  });
  const allergyInteractions: AllergyInteraction[] = (response.allergies ?? []).map((allergy) => {
    return {
      message: allergy.message,
    };
  });
  return {
    drugInteractions,
    allergyInteractions,
  };
};

export const findPrescriptionsForInteractions = async (
  patientId: string | undefined,
  interactionsResponse: ErxCheckPrecheckInteractionsResponse,
  oystehr: Oystehr
): Promise<MedicationRequest[]> => {
  const interactingDrugIds = interactionsResponse.medications.flatMap(
    (medication) => medication.medications?.map((nestedMedication) => nestedMedication.id.toString()) ?? []
  );
  if (interactingDrugIds.length === 0) {
    return [];
  }
  return (
    await oystehr.fhir.search<MedicationRequest>({
      resourceType: 'MedicationRequest',
      params: [
        {
          name: 'status',
          value: 'completed',
        },
        {
          name: 'subject',
          value: 'Patient/' + patientId,
        },
        {
          name: '_tag',
          value: 'erx-medication',
        },
        {
          name: 'code',
          value: interactingDrugIds.map((drugId) => MEDISPAN_DISPENSABLE_DRUG_ID_CODE_SYSTEM + '|' + drugId).join(','),
        },
      ],
    })
  ).unbundle();
};

export const interactionsUnresolved = (interactions: MedicationInteractions | undefined): boolean => {
  const unresolvedInteraction = [
    ...(interactions?.drugInteractions ?? []),
    ...(interactions?.allergyInteractions ?? []),
  ].find((interaction) => interaction.overrideReason == null);
  return unresolvedInteraction != null;
};
