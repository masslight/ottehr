import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Encounter, MedicationAdministration } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { createReference } from 'utils/lib/fhir/helpers';
import { mapFhirToOrderStatus } from 'utils/lib/fhir/medication-administration';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  MEDICATION_ADMINISTRATION_PERFORMER_TYPE_SYSTEM,
  PRACTITIONER_ORDERED_MEDICATION_CODE,
} from 'utils/lib/types/api/medication-administration.constants';
import {
  CreateUpdateImmunizationOrderRequest,
  CreateUpdateImmunizationOrderResponse,
} from 'utils/lib/types/data/immunization/types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient, fillMeta, validateJsonBody } from '../../../shared/helpers';
import { getMyPractitionerId } from '../../../shared/practitioners';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { assertVisitAllowsOrders } from '../../easy-chart-shared/visit-lock';
import {
  applyOrderAdministrationDetails,
  IMMUNIZATION_ORDER_CREATED_DATETIME_EXTENSION_URL,
  updateOrderDetails,
  validateAdministrationDetailsValues,
  validateOrderDetails,
} from '../common';

let m2mToken: string;

const ZAMBDA_NAME = 'create-update-immunization-order';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  const userToken = input.headers.Authorization.replace('Bearer ', '');
  const validatedInput = await complexValidation(oystehr, validatedParameters, userToken);
  let response;
  if (validatedParameters.orderId) {
    response = await updateImmunizationOrder(oystehr, validatedParameters);
  } else {
    response = await createImmunizationOrder(oystehr, validatedParameters, validatedInput);
  }
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

interface ImmunizationOrderValidationOutput {
  userPractitionerId: string;
  encounter: Encounter | undefined;
}

async function complexValidation(
  oystehr: Oystehr,
  input: CreateUpdateImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'>,
  userToken: string
): Promise<ImmunizationOrderValidationOutput> {
  const [userPractitionerIdResult, encounterResult] = await Promise.allSettled([
    getMyPractitionerId(userToken, input.secrets),
    input.orderId
      ? undefined
      : oystehr.fhir.get<Encounter>({
          resourceType: 'Encounter',
          id: input.encounterId,
        }),
  ]);
  return {
    userPractitionerId: settledValueOrThrow(userPractitionerIdResult),
    encounter: settledValueOrThrow(encounterResult),
  };
}

async function createImmunizationOrder(
  oystehr: Oystehr,
  input: CreateUpdateImmunizationOrderRequest,
  { userPractitionerId, encounter }: ImmunizationOrderValidationOutput
): Promise<CreateUpdateImmunizationOrderResponse> {
  const { encounterId, details, administrationDetails } = input;
  if (!encounter) {
    throw new Error('Encounter is required to create an immunization order');
  }
  await assertVisitAllowsOrders(oystehr, encounterId, ZAMBDA_NAME);
  if (!encounter.subject) {
    throw new Error(`Encounter ${encounter.id} has no subject`);
  }
  const medicationAdministration: MedicationAdministration = {
    resourceType: 'MedicationAdministration',
    subject: encounter.subject,
    context: createReference(encounter),
    status: 'in-progress',
    performer: [
      {
        actor: { reference: `Practitioner/${userPractitionerId}` },
        function: {
          coding: [
            {
              system: MEDICATION_ADMINISTRATION_PERFORMER_TYPE_SYSTEM,
              code: PRACTITIONER_ORDERED_MEDICATION_CODE,
            },
          ],
        },
      },
    ],
    effectiveDateTime: DateTime.now().toISO(),
    extension: [
      {
        url: IMMUNIZATION_ORDER_CREATED_DATETIME_EXTENSION_URL,
        valueDateTime: DateTime.now().toISO(),
      },
    ],
    meta: fillMeta('immunization', 'immunization'),
  };
  await updateOrderDetails(medicationAdministration, details, oystehr);
  applyOrderAdministrationDetails(medicationAdministration, administrationDetails);
  const createdMedicationAdministration = await oystehr.fhir.create(medicationAdministration);
  return {
    orderId: createdMedicationAdministration.id!,
  };
}

export async function updateImmunizationOrder(
  oystehr: Oystehr,
  input: CreateUpdateImmunizationOrderRequest
): Promise<CreateUpdateImmunizationOrderResponse> {
  const { orderId, details, administrationDetails } = input;
  const medicationAdministration = await oystehr.fhir.get<MedicationAdministration>({
    resourceType: 'MedicationAdministration',
    id: orderId!,
  });
  const storedEncounterId = getIdFromReference(medicationAdministration.context?.reference);
  if (storedEncounterId) await assertVisitAllowsOrders(oystehr, storedEncounterId, ZAMBDA_NAME);
  // administered orders are edited through administer-immunization-order, which keeps statements and CPT lines in sync
  if (administrationDetails && medicationAdministration.status !== 'in-progress') {
    const currentStatus = mapFhirToOrderStatus(medicationAdministration);
    throw INVALID_INPUT_ERROR(`Can't update administration details of an order in "${currentStatus}" status`);
  }
  await updateOrderDetails(medicationAdministration, details, oystehr);
  applyOrderAdministrationDetails(medicationAdministration, administrationDetails);
  await oystehr.fhir.update(medicationAdministration);
  return {
    orderId: medicationAdministration.id!,
  };
}

export function validateRequestParameters(
  input: ZambdaInput
): CreateUpdateImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'> {
  const { orderId, encounterId, details, administrationDetails } = validateJsonBody(input);

  const missingFields: string[] = [];
  if (!encounterId) missingFields.push('encounterId');
  missingFields.push(...validateOrderDetails(details));
  if (missingFields.length > 0) throw new Error(`Missing required fields [${missingFields.join(', ')}]`);
  validateAdministrationDetailsValues(administrationDetails);

  return {
    orderId,
    encounterId,
    details,
    administrationDetails,
    secrets: input.secrets,
  };
}
