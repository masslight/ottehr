import Oystehr, { BatchInputPostRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import { DeviceRequest, FhirResource, Practitioner, Procedure } from 'fhir/r4b';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { CPTCodeDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { CreateDmeOrderInputSchema, CreateDmeOrderResponse } from 'utils/lib/types/api/dme.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken, getUserToken } from '../../../shared/auth';
import { makeCPTCodeDTO } from '../../../shared/chart-data';
import { makeDmeBillingProcedures, makeDmeDeviceRequest, makeDmeProvenance } from '../../../shared/dme';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../../shared/validation';
import { assertVisitIsEditable } from '../../easy-chart-shared/visit-lock';
import {
  DmeEncounterContext,
  fetchDmeEncounterContext,
  fetchOrderingPractitioner,
  makeBillingProcedureRequests,
  makeDmeDispenseTask,
  resolveCallerPractitionerId,
  runDmeTransaction,
} from '../shared/order-helpers';

let m2mToken: string;
const ZAMBDA_NAME = 'create-dme-order';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const userToken = getUserToken(input);
  const params = validateWithSchema(CreateDmeOrderInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  const validatedInput = await complexValidation(params, userToken, oystehr);
  const response = await createDmeOrder(params, validatedInput, oystehr);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

interface CreateDmeOrderValidationOutput {
  callerPractitionerId: string | undefined;
  context: DmeEncounterContext;
  orderingPractitioner: Practitioner;
}

const complexValidation = async (
  params: ValidatedZambdaInput<typeof CreateDmeOrderInputSchema>,
  userToken: string,
  oystehr: Oystehr
): Promise<CreateDmeOrderValidationOutput> => {
  const [visitEditableResult, callerPractitionerIdResult, contextResult, orderingPractitionerResult] =
    await Promise.allSettled([
      assertVisitIsEditable(oystehr, params.encounterId, ZAMBDA_NAME),
      resolveCallerPractitionerId(userToken, params.secrets),
      fetchDmeEncounterContext(params.encounterId, oystehr),
      fetchOrderingPractitioner(params.orderedByPractitionerId, oystehr),
    ]);
  settledValueOrThrow(visitEditableResult);
  return {
    callerPractitionerId: settledValueOrThrow(callerPractitionerIdResult),
    context: settledValueOrThrow(contextResult),
    orderingPractitioner: settledValueOrThrow(orderingPractitionerResult),
  };
};

const createDmeOrder = async (
  params: ValidatedZambdaInput<typeof CreateDmeOrderInputSchema>,
  { callerPractitionerId, context, orderingPractitioner }: CreateDmeOrderValidationOutput,
  oystehr: Oystehr
): Promise<CreateDmeOrderResponse> => {
  const { secrets: _secrets, encounterId, ...fields } = params;

  const patientId = context.patient.id!;

  const deviceRequestFullUrl = `urn:uuid:${randomUUID()}`;
  const billingRequests = makeBillingProcedureRequests(
    makeDmeBillingProcedures({ fields, encounterId, patientId, deviceRequestReference: deviceRequestFullUrl })
  );
  const deviceRequest = makeDmeDeviceRequest({
    fields,
    encounterId,
    patientId,
    billingProcedureReferences: billingRequests.map((request) => request.fullUrl),
  });
  const requests: BatchInputPostRequest<FhirResource>[] = [
    { method: 'POST', url: '/DeviceRequest', resource: deviceRequest, fullUrl: deviceRequestFullUrl },
    ...billingRequests,
  ];
  const provenance = makeDmeProvenance({
    target: deviceRequestFullUrl,
    activity: 'create',
    callerPractitionerId,
    requesterReference: deviceRequest.requester?.reference,
  });
  if (provenance) requests.push({ method: 'POST', url: '/Provenance', resource: provenance });

  if (!fields.external) {
    requests.push({
      method: 'POST',
      url: '/Task',
      resource: makeDmeDispenseTask({
        deviceRequestReference: deviceRequestFullUrl,
        itemName: fields.itemName,
        orderDate: deviceRequest.authoredOn,
        providerName: getFullestAvailableName(orderingPractitioner),
        context,
      }),
    });
  }

  const created = await runDmeTransaction(requests, oystehr);
  const deviceRequestId = created.find((r): r is DeviceRequest => r.resourceType === 'DeviceRequest')?.id;
  if (!deviceRequestId) throw new Error('DME order was not created');

  const cptCodesSaved = created
    .filter((r): r is Procedure => r.resourceType === 'Procedure')
    .map(makeCPTCodeDTO)
    .filter((dto): dto is CPTCodeDTO => !!dto);

  return { deviceRequestId, cptCodesSaved };
};
