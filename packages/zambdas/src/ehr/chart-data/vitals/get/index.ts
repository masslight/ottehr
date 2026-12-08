import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter, Location, Observation, ObservationComponent, Patient, Practitioner } from 'fhir/r4b';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { getFullName } from 'utils/lib/fhir/patient';
import {
  extractBloodPressureObservationMethod,
  extractDotVisionScreening,
  extractHeartbeatObservationMethod,
  extractOxygenSatObservationFields,
  extractTemperatureObservationMethod,
  extractVisionValues,
  LOINC_SYSTEM,
  parseLastMenstrualPeriodObservation,
  VITAL_DIASTOLIC_BLOOD_PRESSURE_LOINC_CODE,
  VITAL_SYSTOLIC_BLOOD_PRESSURE_LOINC_CODE,
  VITAL_WEIGHT_PATIENT_REFUSED_OPTION_SNOMED_CODE,
} from 'utils/lib/fhir/vitals';
import { VitalsSchema } from 'utils/lib/helpers/vitals/config-schema';
import { convertVitalsListToMap } from 'utils/lib/helpers/vitals/utils';
import { withoutBMIUnder24Months } from 'utils/lib/helpers/vitals/vitals-bmi.helper';
import { VitalFieldNames } from 'utils/lib/types/api/chart-data/chart-data.constants';
import {
  PATIENT_VITALS_META_SYSTEM,
  VitalsBloodPressureObservationDTO,
  VitalsHeartbeatObservationDTO,
  VitalsObservationDTO,
  VitalsOxygenSatObservationDTO,
  VitalsTemperatureObservationDTO,
  VitalsVisionObservationDTO,
  VitalsWeightObservationDTO,
  VitalsWeightOption,
} from 'utils/lib/types/api/chart-data/chart-data.types';
import { GetVitalsResponseData } from 'utils/lib/types/api/chart-data/get-vitals.types';
import {
  FHIR_RESOURCE_NOT_FOUND,
  FHIR_RESOURCE_NOT_FOUND_CUSTOM,
  INVALID_INPUT_ERROR,
  MISSING_REQUIRED_PARAMETERS,
} from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { isValidUUID } from 'utils/lib/validation/helper';
import * as z from 'zod';
import { checkOrCreateM2MClientToken } from '../../../../shared/auth';
import { createClinicalOystehrClient, resolveTimezone } from '../../../../shared/helpers';
import { wrapHandler } from '../../../../shared/sentry';
import { ZambdaInput } from '../../../../shared/types/common';
import {
  getVitalsEngineConfig,
  resolveVitalAlertCriticality,
  VitalAlertContext,
} from '../../../../shared/vitals-alert-config';

let m2mToken: string;
const ZAMBDA_NAME = 'get-vitals';
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { encounterId, mode, secrets } = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  console.log(`Performing complex validation for encounterId: ${encounterId}, mode: ${mode}`);
  const effectInput = await complexValidation({ encounterId, mode, secrets }, oystehr);
  const results = await performEffect(effectInput, oystehr);

  return {
    body: JSON.stringify(results),
    statusCode: 200,
  };
});

const performEffect = async (input: EffectInput, oystehr: Oystehr): Promise<GetVitalsResponseData> => {
  const { encounter, mode, patient, timezone, visitStart, vitalsAlertConfig } = input;
  const alertContext: VitalAlertContext = {
    patientDOB: patient.birthDate,
    patientSex: patient.gender,
    vitalsAlertConfig,
  };
  if (!mode.historical) {
    // Fetch current vitals for the encounter
    const list = await fetchVitalsForEncounter(encounter.id, oystehr, alertContext);
    const map = convertVitalsListToMap(withoutBMIUnder24Months(list, patient.birthDate, timezone, visitStart));
    return map;
  } else {
    const list = await fetchVitalsPriorToEncounter(
      { patientId: input.patientId, searchBefore: mode.searchBefore, encounterId: encounter.id },
      oystehr,
      alertContext
    );
    const map = convertVitalsListToMap(withoutBMIUnder24Months(list, patient.birthDate, timezone));
    return map;
  }
};

const fetchVitalsForEncounter = async (
  encounterId: string,
  oystehr: Oystehr,
  alertContext: VitalAlertContext
): Promise<any> => {
  const currentVitalsAndPerformers = (
    await oystehr.fhir.search<Observation | Practitioner>({
      resourceType: 'Observation',
      params: [
        { name: 'encounter._id', value: encounterId },
        { name: 'status:not', value: 'entered-in-error,cancelled,unknown,cannot-be-obtained' },
        { name: '_tag', value: `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}|` },
        { name: '_include', value: 'Observation:performer' },
        { name: '_sort', value: '-date' }, // Sort by date descending
      ],
    })
  ).unbundle();

  const observations = currentVitalsAndPerformers.filter((res) => res.resourceType === 'Observation') as Observation[];
  const practitioners = currentVitalsAndPerformers.filter(
    (res) => res.resourceType === 'Practitioner'
  ) as Practitioner[];

  return parseResourcesToDTOs(observations, practitioners, alertContext);
};

interface FetchHistoricalVitalsInput {
  patientId: string;
  searchBefore: string;
  encounterId: string; // Optional, used to exclude current encounter observations
}

const fetchVitalsPriorToEncounter = async (
  input: FetchHistoricalVitalsInput,
  oystehr: Oystehr,
  alertContext: VitalAlertContext
): Promise<any> => {
  const { patientId, searchBefore, encounterId } = input;
  const currentVitalsAndPerformers = (
    await oystehr.fhir.search<Observation | Practitioner>({
      resourceType: 'Observation',
      params: [
        { name: 'patient._id', value: patientId },
        { name: 'status:not', value: 'entered-in-error,cancelled,unknown,cannot-be-obtained' }, // Exclude observations that are entered in error
        { name: 'date', value: `lt${searchBefore}` }, // Fetch observations before the encounter start date
        { name: '_tag', value: `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}|` },
        { name: '_include', value: 'Observation:performer' },
        { name: '_sort', value: '-date' }, // Sort by date descending
      ],
    })
  ).unbundle();

  // filter out observations that are part of the current encounter
  // todo: :not modifier isn't supported by Oystehr fhir api currently, but have put in a request to add it
  // once it is added, this can be removed and the filtering done in the query

  const observations = currentVitalsAndPerformers.filter((res) => {
    if (res.resourceType !== 'Observation') {
      return false;
    }
    return res.encounter?.reference?.replace('Encounter/', '') !== encounterId;
  }) as Observation[];
  const practitioners = currentVitalsAndPerformers.filter(
    (res) => res.resourceType === 'Practitioner'
  ) as Practitioner[];

  return parseResourcesToDTOs(observations, practitioners, alertContext);
};

const fieldNameSchema = z.nativeEnum(VitalFieldNames);

export const parseResourcesToDTOs = (
  observations: Observation[],
  practitioners: Practitioner[],
  alertContext: VitalAlertContext
): VitalsObservationDTO[] => {
  const observationPerformerMap = new Map<string, Practitioner>();
  observations.forEach((obs) => {
    const performer = practitioners.find(
      (tempPractitioner) =>
        obs.performer?.some((p) => p.reference?.replace('Practitioner/', '') === tempPractitioner.id)
    );
    if (performer && obs.id) {
      observationPerformerMap.set(obs.id, performer);
    }
  });

  // console.log('Observation to performer map:', observationPerformerMap, observations.length, practitioners.length);

  const vitalsDTOs: VitalsObservationDTO[] = Array.from(observationPerformerMap.entries()).flatMap(
    ([obsId, performer]) => {
      const observation = observations.find((obs) => obs.id === obsId);
      if (!observation || !observation.id) return [];
      // todo: don't base this on meta tag, but on the observation code
      const fieldCode = observation?.meta?.tag?.find(
        (tag) => tag.system === `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}`
      )?.code;

      if (!fieldCode) return [];

      const parsedField = fieldNameSchema.safeParse(fieldCode);
      if (!parsedField.success) return [];

      const field = parsedField.data;

      let vitalObservation: VitalsObservationDTO | undefined = undefined;

      if (field === VitalFieldNames.VitalBloodPressure) {
        vitalObservation = parseBloodPressureObservation(observation, performer);
      } else if (field === VitalFieldNames.VitalVision) {
        vitalObservation = parseVisionObservation(observation, performer);
      } else if (field === VitalFieldNames.VitalWeight) {
        vitalObservation = parseWeightObservation(observation, performer);
      } else if (field === VitalFieldNames.VitalLastMenstrualPeriod) {
        vitalObservation = parseLastMenstrualPeriodObservation(observation, performer);
      } else {
        vitalObservation = parseNumericValueObservation(observation, performer, field);
      }

      if (vitalObservation) {
        vitalObservation.alertCriticality = resolveVitalAlertCriticality(observation, vitalObservation, alertContext);
        return vitalObservation;
      }
      return [];
    }
  );
  return vitalsDTOs;
};

const parseBloodPressureObservation = (
  observation: Observation,
  performer: Practitioner
): VitalsBloodPressureObservationDTO | undefined => {
  // if (observation.code?.coding?.[0]?.code !== '85354-9') return undefined; interesting suggestion from AI...
  const systolicBP = observation.component?.find(
    (comp) =>
      comp.code?.coding?.some(
        (cc) => cc.code === VITAL_SYSTOLIC_BLOOD_PRESSURE_LOINC_CODE && cc.system === LOINC_SYSTEM
      )
  )?.valueQuantity?.value;
  const diastolicBP = observation.component?.find(
    (comp) =>
      comp.code?.coding?.some(
        (cc) => cc.code === VITAL_DIASTOLIC_BLOOD_PRESSURE_LOINC_CODE && cc.system === LOINC_SYSTEM
      )
  )?.valueQuantity?.value;
  if (systolicBP === undefined || diastolicBP === undefined) return undefined;
  return {
    resourceId: observation.id,
    field: VitalFieldNames.VitalBloodPressure,
    systolicPressure: systolicBP,
    diastolicPressure: diastolicBP,
    authorId: performer.id,
    authorName: getFullName(performer),
    observationMethod: extractBloodPressureObservationMethod(observation),
    lastUpdated: observation.effectiveDateTime || '',
  };
};

export const extractWeightOptions = (components: ObservationComponent[]): VitalsWeightOption[] => {
  const allExtraWeightOptions: VitalsWeightOption[] = ['patient_refused'];

  return allExtraWeightOptions.filter((option) => {
    let optionCode = '';
    if (option === 'patient_refused') {
      optionCode = VITAL_WEIGHT_PATIENT_REFUSED_OPTION_SNOMED_CODE;
    }

    const optionComponent = components.find((cmp) => {
      return cmp.code?.coding?.find((coding) => coding?.code === optionCode);
    });

    return optionComponent?.valueBoolean === true;
  });
};

const parseWeightObservation = (
  observation: Observation,
  performer: Practitioner
): VitalsWeightObservationDTO | undefined => {
  const fieldCode = observation?.meta?.tag?.find(
    (tag) => tag.system === `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}`
  )?.code;

  if (fieldCode !== VitalFieldNames.VitalWeight) return undefined;

  const value = observation.valueQuantity?.value;
  const components = observation.component || [];
  const weightOptions = extractWeightOptions(components);

  if (weightOptions.includes('patient_refused')) {
    return {
      resourceId: observation.id,
      field: VitalFieldNames.VitalWeight,
      extraWeightOptions: ['patient_refused'],
      authorId: performer.id,
      authorName: getFullName(performer),
      lastUpdated: observation.effectiveDateTime || '',
    };
  }

  if (value === undefined) return undefined;

  return {
    resourceId: observation.id,
    field: VitalFieldNames.VitalWeight,
    value,
    extraWeightOptions: weightOptions,
    authorId: performer.id,
    authorName: getFullName(performer),
    lastUpdated: observation.effectiveDateTime || '',
  };
};

const parseVisionObservation = (
  observation: Observation,
  performer: Practitioner
): VitalsVisionObservationDTO | undefined => {
  // Check if the observation has the correct field code
  const fieldCode = observation?.meta?.tag?.find(
    (tag) => tag.system === `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}`
  )?.code;

  if (fieldCode !== VitalFieldNames.VitalVision) return undefined;

  const components = observation.component || [];

  const {
    leftEyeVisText: leftEyeVisionText,
    rightEyeVisText: rightEyeVisionText,
    bothEyesVisText: bothEyesVisionText,
    visionOptions,
  } = extractVisionValues(components);

  const dotVisionScreening = extractDotVisionScreening(components, observation.derivedFrom);

  if (
    leftEyeVisionText === undefined &&
    rightEyeVisionText === undefined &&
    bothEyesVisionText === undefined &&
    (!visionOptions || visionOptions.length === 0) &&
    dotVisionScreening === undefined
  ) {
    return undefined;
  }

  return {
    resourceId: observation.id,
    field: VitalFieldNames.VitalVision,
    leftEyeVisionText: leftEyeVisionText ?? '',
    rightEyeVisionText: rightEyeVisionText ?? '',
    bothEyesVisionText,
    authorId: performer.id,
    authorName: getFullName(performer),
    lastUpdated: observation.effectiveDateTime || '',
    extraVisionOptions: visionOptions,
    dotVisionScreening,
  };
};

type AllOtherFields =
  | VitalFieldNames.VitalHeartbeat
  | VitalFieldNames.VitalOxygenSaturation
  | VitalFieldNames.VitalTemperature
  | VitalFieldNames.VitalRespirationRate
  | VitalFieldNames.VitalHeight
  | VitalFieldNames.VitalHeadCircumference
  | VitalFieldNames.VitalWeight
  | VitalFieldNames.VitalBMI;

const parseNumericValueObservation = (
  observation: Observation,
  performer: Practitioner,
  field: AllOtherFields
): VitalsObservationDTO | undefined => {
  const value = observation.valueQuantity?.value;
  if (value === undefined) return undefined;
  const baseFields = {
    resourceId: observation.id,
    field,
    value,
    authorId: performer.id,
    authorName: getFullName(performer),
    lastUpdated: observation.effectiveDateTime || '',
  };
  if (field === VitalFieldNames.VitalOxygenSaturation) {
    return {
      ...baseFields,
      ...extractOxygenSatObservationFields(observation),
    } as VitalsOxygenSatObservationDTO;
  }
  if (field === VitalFieldNames.VitalHeartbeat) {
    return {
      ...baseFields,
      observationMethod: extractHeartbeatObservationMethod(observation),
    } as VitalsHeartbeatObservationDTO;
  }
  if (field === VitalFieldNames.VitalTemperature) {
    return {
      ...baseFields,
      observationMethod: extractTemperatureObservationMethod(observation),
    } as VitalsTemperatureObservationDTO;
  }
  return baseFields;
};

interface InputParameters {
  secrets: any;
  encounterId: string;
  mode: 'current' | 'historical';
}

const validateRequestParameters = (input: ZambdaInput): InputParameters => {
  if (!input.body) {
    throw new Error('Request body is required');
  }

  // The wire field is `currentOrHistorical` (not `mode`): the Oystehr SDK reserves a `mode` key on
  // zambda.execute payloads as a request-context option, so a `mode` field would be stripped from
  // the payload. Internally we keep calling the value `mode` for readability.
  const { encounterId, currentOrHistorical: mode } = JSON.parse(input.body);
  const secrets = input.secrets;

  const missingParams: string[] = [];

  if (!encounterId) {
    missingParams.push('encounterId');
  }

  if (!mode) {
    missingParams.push('currentOrHistorical');
  }

  if (missingParams.length > 0) {
    throw MISSING_REQUIRED_PARAMETERS(missingParams);
  }

  if (typeof encounterId !== 'string' || !isValidUUID(encounterId)) {
    throw INVALID_INPUT_ERROR(`"${encounterId}" is not a valid UUID`);
  }

  if (typeof mode !== 'string' || (mode !== 'current' && mode !== 'historical')) {
    throw INVALID_INPUT_ERROR(`Invalid currentOrHistorical, "${mode}", specified - must be "current" or "historical"`);
  }

  return { encounterId, mode, secrets };
};

interface EncounterWithId extends Encounter {
  id: string;
}

interface EncounterInput {
  encounter: EncounterWithId;
  mode: { historical: true; searchBefore: string } | { historical: false };
  patientId: string;
  patient: Patient;
  timezone: string;
  visitStart?: string;
}

interface EffectInput extends EncounterInput {
  vitalsAlertConfig: VitalsSchema;
}

const complexValidation = async (input: InputParameters, oystehr: Oystehr): Promise<EffectInput> => {
  const [encounterInputResult, vitalsAlertConfigResult] = await Promise.allSettled([
    validateEncounter(input, oystehr),
    getVitalsEngineConfig(oystehr),
  ]);
  return {
    ...settledValueOrThrow(encounterInputResult),
    vitalsAlertConfig: settledValueOrThrow(vitalsAlertConfigResult),
  };
};

const validateEncounter = async (input: InputParameters, oystehr: Oystehr): Promise<EncounterInput> => {
  // Add any complex validation logic here if needed
  const { encounterId, mode } = input;
  const resourcesFound = (
    await oystehr.fhir.search<Encounter | Patient | Appointment | Location>({
      resourceType: 'Encounter',
      params: [
        {
          name: '_id',
          value: encounterId,
        },
        {
          name: '_include',
          value: 'Encounter:patient',
        },
        {
          name: '_include',
          value: 'Encounter:appointment',
        },
        {
          name: '_include:iterate',
          value: 'Appointment:location',
        },
      ],
    })
  ).unbundle();
  const maybeEncounter = resourcesFound.find((res) => res.resourceType === 'Encounter') as Encounter | undefined;
  const patient = resourcesFound.find((res) => res.resourceType === 'Patient') as Patient | undefined;
  const patientId = patient?.id;
  const maybeAppointment = resourcesFound.find((res) => res.resourceType === 'Appointment') as Appointment | undefined;
  const location = resourcesFound.find((res) => res.resourceType === 'Location') as Location | undefined;
  const timezone = resolveTimezone(undefined, location);

  if (!maybeEncounter) {
    throw FHIR_RESOURCE_NOT_FOUND('Encounter');
  }
  if (!patient || !patientId) {
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No patient found for Encounter/${encounterId}`);
  }
  if (!maybeEncounter.id) {
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No id found for Encounter/${encounterId}`);
  }
  // The cast is not strictly necessary since we've checked maybeEncounter.id exists,
  // but TypeScript cannot guarantee at compile time that maybeEncounter has an id.
  // To avoid the cast, we use an object spread to assert the type:
  const encounter: EncounterWithId = { ...maybeEncounter, id: maybeEncounter.id };

  if (mode === 'historical' && !maybeAppointment) {
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No appointment found for Encounter/${encounterId}`);
  }

  const start = maybeAppointment?.start;

  if (mode === 'historical' && !start) {
    throw INVALID_INPUT_ERROR(
      `"${encounterId}" does not reference an Appointment resource with a start time, which is required for historical mode.`
    );
  } else if (mode === 'historical') {
    return {
      encounter,
      mode: { historical: true, searchBefore: start || '' },
      patientId,
      patient,
      timezone,
    };
  }

  return {
    encounter,
    mode: { historical: false },
    patientId,
    patient,
    timezone,
    visitStart: start ?? encounter.period?.start,
  };
};
