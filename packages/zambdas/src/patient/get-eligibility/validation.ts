// cSpell:ignore olicy
import Oystehr from '@oystehr/sdk';
import { Appointment, Location, QuestionnaireResponseItem } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BillingProviderDataObject, getBillingProviderData, GetBillingProviderInput } from 'utils/lib/fhir/billing';
import { getLocationIdFromAppointment } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { flattenItems } from 'utils/lib/helpers/paperwork/validation';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { PatientAccountAndCoverageResources } from 'utils/lib/types/data/account';
import {
  BillingProviderResource,
  GetEligibilityInsuranceData,
  GetEligibilityPolicyHolder,
} from 'utils/lib/types/data/telemed/eligibility.types';
import { InsurancePlanDTO } from 'utils/lib/types/data/telemed/insurances.types';
import {
  APIErrorCode,
  BILLING_PROVIDER_RESOURCE_NOT_FOUND,
  INVALID_INPUT_ERROR,
  MISSING_REQUEST_BODY,
  MISSING_REQUIRED_PARAMETERS,
} from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { isFullFhirDateString } from 'utils/lib/utils/date';
import { getLocalDateOfService } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { getAccountAndCoverageResourcesForPatient } from '../../ehr/shared/harvest';
import { ZambdaInput } from '../../shared/types/common';

interface GetEligibilityStandardInput {
  type: 'standard';
  patientId: string;
  coverageToCheck: 'primary' | 'secondary';
  appointmentId?: string;
  billingProvider?: string;
  servicedDate?: string;
  secrets: Secrets | null;
}

interface GetEligibilityPrevalidationInput {
  type: 'prevalidation';
  patientId: string;
  responseItems: QuestionnaireResponseItem[];
  secrets: Secrets | null;
  appointmentId?: string;
}
type GetEligibilityInput = GetEligibilityStandardInput | GetEligibilityPrevalidationInput;

export function validateRequestParameters(input: ZambdaInput): GetEligibilityInput {
  if (!input.body) {
    throw MISSING_REQUEST_BODY;
  }

  const { appointmentId, patientId, coveragePrevalidationInput, billingProvider, coverageToCheck, servicedDate } =
    JSON.parse(input.body);

  if (appointmentId && !isValidUUID(appointmentId)) {
    throw INVALID_INPUT_ERROR('Parameter "appointmentId" must be a valid UUID.');
  }
  if (!patientId || !isValidUUID(patientId)) {
    console.error('Invalid patientId', patientId);
    throw INVALID_INPUT_ERROR('Parameter "patientId" must be included in input body and be a valid UUID.');
  }
  if (servicedDate !== undefined && (typeof servicedDate !== 'string' || !isFullFhirDateString(servicedDate))) {
    throw INVALID_INPUT_ERROR('Parameter "servicedDate" must be a date in the format yyyy-MM-dd.');
  }
  if (billingProvider && typeof billingProvider !== 'string') {
    throw INVALID_INPUT_ERROR('Parameter "billingProvider" must be a string.');
  }

  const [billingProviderType, billingProviderId] = billingProvider?.split('/') ?? [];
  if (billingProvider && (!billingProviderType || !billingProviderId)) {
    throw INVALID_INPUT_ERROR('Parameter "billingProvider" must be a valid FHIR reference.');
  }
  if (billingProvider && !isValidUUID(billingProviderId)) {
    throw INVALID_INPUT_ERROR('Parameter "billingProvider" must be a valid FHIR reference.');
  }
  if (billingProvider && ['Practitioner', 'Location', 'Organization'].includes(billingProviderType) === false) {
    throw INVALID_INPUT_ERROR(
      'Parameter "billingProvider" must be a valid FHIR reference of type Practitioner, Location, or Organization.'
    );
  }

  if (coveragePrevalidationInput !== undefined) {
    const { responseItems } = coveragePrevalidationInput;
    if (responseItems === undefined) {
      throw MISSING_REQUIRED_PARAMETERS(['prevalidationInput.responseItems']);
    }
    if (responseItems !== undefined && (!Array.isArray(responseItems) || typeof responseItems[0] !== 'object')) {
      throw INVALID_INPUT_ERROR(
        'Parameter "prevalidationInput.responseItems" must be an array of objects when included'
      );
    }
    if (responseItems) {
      return {
        type: 'prevalidation',
        appointmentId,
        patientId,
        secrets: input.secrets,
        responseItems: responseItems as QuestionnaireResponseItem[],
      };
    }
  }

  if (coverageToCheck === undefined || (coverageToCheck !== 'primary' && coverageToCheck !== 'secondary')) {
    throw INVALID_INPUT_ERROR('Parameter "coverageToCheck" is required and must be either "primary" or "secondary".');
  }
  return {
    type: 'standard',
    appointmentId,
    coverageToCheck: coverageToCheck as 'primary' | 'secondary',
    patientId,
    billingProvider,
    servicedDate,
    secrets: input.secrets,
  };
}

export interface EligibilityCheckPrevalidationStructuredInput {
  type: 'prevalidation';
  patientId: string;
  primaryInsuranceData: GetEligibilityInsuranceData;
  primaryPolicyHolder: GetEligibilityPolicyHolder;
  appointmentId?: string;
  appointment?: Appointment;
  secondaryInsuranceData?: GetEligibilityInsuranceData;
  secondaryPolicyHolder?: GetEligibilityPolicyHolder;
}

export interface EligibilityCheckStandardStructuredInput {
  type: 'standard';
  patientId: string;
  coverageResources: PatientAccountAndCoverageResources;
  billingProvider: string;
  coverageToCheck: 'primary' | 'secondary';
  appointmentId?: string;
  appointment?: Appointment;
  /** The date of service to check benefits for: the requested one, else the appointment's, else today. */
  servicedDate: string;
}

type EligibilityCheckStructuredInput =
  | EligibilityCheckPrevalidationStructuredInput
  | EligibilityCheckStandardStructuredInput;

export const complexInsuranceValidation = async (
  input: GetEligibilityInput,
  oystehr: Oystehr
): Promise<EligibilityCheckStructuredInput> => {
  const { appointmentId, patientId } = input;

  const getAppointment = async (): Promise<Appointment | undefined> => {
    if (!appointmentId) return undefined;
    const appointmentResource = await oystehr.fhir.get<Appointment>({
      resourceType: 'Appointment',
      id: appointmentId,
    });
    if (!appointmentResource) {
      throw APIErrorCode.APPOINTMENT_NOT_FOUND;
    }
    return appointmentResource;
  };

  if (input.type === 'prevalidation') {
    const appointment = await getAppointment();
    const { responseItems } = input;
    const primaryPolicyHolder = mapResponseItemsToInsurancePolicyHolder(responseItems);
    const primaryInsuranceData = mapResponseItemsToInsuranceData(responseItems);
    const secondaryInsuranceItem = responseItems.find((item) => item.linkId === 'secondary-insurance');
    let secondaryPolicyHolder: GetEligibilityPolicyHolder | undefined;
    let secondaryInsuranceData: GetEligibilityInsuranceData | undefined;
    if (secondaryInsuranceItem !== undefined) {
      try {
        secondaryPolicyHolder = mapResponseItemsToInsurancePolicyHolder(secondaryInsuranceItem?.item ?? [], '-2');
        secondaryInsuranceData = mapResponseItemsToInsuranceData(secondaryInsuranceItem.item ?? [], '-2');
      } catch (e) {
        console.error('Error parsing secondary insurance data', e);
        secondaryPolicyHolder = undefined;
        secondaryInsuranceData = undefined;
      }
    }
    console.log('primaryPolicyHolder', JSON.stringify(primaryPolicyHolder));
    console.log('primaryInsuranceData', JSON.stringify(primaryInsuranceData));
    return {
      type: 'prevalidation',
      appointmentId,
      patientId,
      primaryInsuranceData,
      primaryPolicyHolder,
      secondaryInsuranceData,
      secondaryPolicyHolder,
      appointment,
    };
  } else {
    const { billingProvider: maybeBillingProvider, coverageToCheck } = input;

    const [appointmentResult, billingProviderResult, coverageResourcesResult] = await Promise.allSettled([
      getAppointment(),
      resolveBillingProviderReference(maybeBillingProvider, oystehr, input.secrets),
      getAccountAndCoverageResourcesForPatient(patientId, oystehr),
    ]);
    const appointment = settledValueOrThrow(appointmentResult);
    const billingProvider = settledValueOrThrow(billingProviderResult);
    const coverageResources = settledValueOrThrow(coverageResourcesResult);
    const servicedDate = input.servicedDate ?? (await getAppointmentDateOfService(appointment, oystehr));
    return {
      type: 'standard',
      appointmentId,
      patientId,
      billingProvider,
      coverageResources,
      appointment,
      coverageToCheck,
      servicedDate,
    };
  }
};

// The calendar day of the visit in its location's timezone, the same rule claims use for their date of service.
export const getAppointmentDateOfService = async (
  appointment: Appointment | undefined,
  oystehr: Oystehr
): Promise<string> => {
  if (!appointment?.start) return DateTime.now().toISODate();

  const locationId = getLocationIdFromAppointment(appointment);
  const location = locationId
    ? await oystehr.fhir.get<Location>({ resourceType: 'Location', id: locationId })
    : undefined;
  const visitDate = getLocalDateOfService(appointment.start, location);
  // Both are calendar days in the location's timezone; comparing against the server's day would clamp a visit
  // that has already started in a timezone ahead of the server to the day before.
  const today = getLocalDateOfService(DateTime.now().toISO(), location);

  // Payers can't be asked about a visit that hasn't happened yet.
  return visitDate < today ? visitDate : today;
};

export const validateInsuranceRequirements = ({
  insurancePlanDto,
  insuranceData,
  policyHolder,
  primary,
}: {
  insurancePlanDto: InsurancePlanDTO;
  insuranceData: GetEligibilityInsuranceData;
  policyHolder: GetEligibilityPolicyHolder;
  primary: boolean;
}): void => {
  const prefix = (letter: string): string => {
    if (!primary) return `Secondary ${letter.toLowerCase()}`;
    return letter;
  };

  console.log('insurance plan policy holder', JSON.stringify(policyHolder));

  if (insurancePlanDto.requiresSubscriberId && !insuranceData.memberId) {
    throw new Error(`${prefix('M')}ember ID was not provided.`);
  }
  if (insurancePlanDto.requiresSubscriberName && (!policyHolder.firstName || !policyHolder.lastName)) {
    throw new Error(`${prefix('P')}olicy holder's first or last name was not provided.`);
  }
  if (insurancePlanDto.requiresSubscriberDOB && !policyHolder.dob) {
    throw new Error(`${prefix('P')}olicy holder's date of birth was not provided.`);
  }
  if (insurancePlanDto.requiresRelationshipToSubscriber && !policyHolder.relationship) {
    throw new Error(`${prefix('P')}olicy holder's relationship to the insured was not provided.`);
  }
};

const mapResponseItemsToInsuranceData = (
  items: QuestionnaireResponseItem[],
  suffix = ''
): GetEligibilityInsuranceData => {
  let insuranceId, memberId: string | undefined;
  const requiredFields = new Set([`insurance-member-id${suffix}`, `insurance-carrier${suffix}`]);
  flattenItems(items).forEach((i: any) => {
    requiredFields.delete(i.linkId);
    if (i.linkId === `insurance-member-id${suffix}`) {
      memberId = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `insurance-carrier${suffix}`) {
      insuranceId = i.answer?.[0]?.valueReference?.reference?.split('/')?.pop();
    }
  });
  if (insuranceId === undefined || memberId === undefined) {
    const missingVals = Array.from(requiredFields.values()).join(', ');
    throw new Error(
      `Could not perform eligibility check because QuestionnaireResponse page did not include the following items: ${missingVals}`
    );
  }
  return {
    insuranceId,
    memberId,
  };
};

const mapResponseItemsToInsurancePolicyHolder = (
  items: QuestionnaireResponseItem[],
  suffix = ''
): GetEligibilityPolicyHolder => {
  let firstName, lastName, zip, state, address, addressLine2, sex, dob, relationship: string | undefined;
  let isPatient = false;
  items.forEach((i) => {
    if (i.linkId === `patient-relationship-to-insured${suffix}`) {
      isPatient = i.answer?.[0]?.valueString?.toLowerCase() === 'self';
      relationship = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-first-name${suffix}`) {
      firstName = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-last-name${suffix}`) {
      lastName = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-zip${suffix}`) {
      zip = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-state${suffix}`) {
      state = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-address${suffix}`) {
      address = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-address-additional-line${suffix}`) {
      addressLine2 = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-birth-sex${suffix}`) {
      sex = i.answer?.[0]?.valueString;
    }
    if (i.linkId === `policy-holder-dob${suffix}`) {
      dob = i.answer?.[0]?.valueString;
    }
  });

  const policyHolder: GetEligibilityPolicyHolder = {
    firstName,
    lastName,
    zip,
    state,
    address,
    addressLine2,
    sex,
    dob,
    isPatient,
    relationship,
  };
  return policyHolder;
};

type GetBillingProviderInputWithSecrets = GetBillingProviderInput & { secrets: Secrets | null };

export const complexBillingProviderValidation = async (
  plans: GetBillingProviderInput['plans'],
  appointmentId: string,
  secrets: Secrets | null,
  oystehrClient: Oystehr
): Promise<BillingProviderDataObject> => {
  //const { type, reference } = prevalidationInput.billingProviderResource;

  const input: GetBillingProviderInputWithSecrets = {
    plans,
    secrets,
    appointmentId,
  };
  const providerData = await getBillingProviderData(
    input,
    await getDefaultBillingProviderResource(secrets, oystehrClient)
  );

  if (providerData === undefined) {
    throw APIErrorCode.MISSING_BILLING_PROVIDER_DETAILS;
  }
  return providerData;
};

export const getDefaultBillingProviderResource = async (
  secrets: Secrets | null,
  oystehrClient: Oystehr
): Promise<BillingProviderResource> => {
  const defaultBillingResource = getSecret(SecretsKeys.DEFAULT_BILLING_RESOURCE, secrets);
  if (!defaultBillingResource) {
    throw BILLING_PROVIDER_RESOURCE_NOT_FOUND;
  }

  const defaultBillingResourceType = defaultBillingResource.split('/')[0];
  const defaultBillingResourceId = getIdFromReference(defaultBillingResource);

  if (defaultBillingResourceType === undefined || defaultBillingResourceId === undefined) {
    throw BILLING_PROVIDER_RESOURCE_NOT_FOUND;
  }

  const fetchedResources = await oystehrClient.fhir.search<BillingProviderResource>({
    resourceType: defaultBillingResourceType as BillingProviderResource['resourceType'],
    params: [
      {
        name: '_id',
        value: defaultBillingResourceId,
      },
    ],
  });

  const billingResource = fetchedResources?.unbundle()[0];
  if (!billingResource) {
    throw BILLING_PROVIDER_RESOURCE_NOT_FOUND;
  }
  return billingResource;
};

const resolveBillingProviderReference = async (
  providedProviderRef: string | undefined,
  oystehr: Oystehr,
  secrets: Secrets | null
): Promise<string> => {
  if (providedProviderRef === undefined) {
    const defaultProvider = await getDefaultBillingProviderResource(secrets, oystehr);
    return `${defaultProvider.resourceType}/${defaultProvider?.id}`;
  }
  return providedProviderRef;
};
