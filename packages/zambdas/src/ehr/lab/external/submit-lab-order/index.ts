import { BatchInputRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { DocumentReference, FhirResource, Provenance, ServiceRequest } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { userMe } from 'utils/lib/auth/user-me.helper';
import { getPatientFriendlyId } from 'utils/lib/fhir/patient';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { externalLabOrderUsesFriendlyPatientId } from 'utils/lib/helpers/labs/helpers';
import { MANUAL_EXTERNAL_LAB_ORDER_CATEGORY_CODING } from 'utils/lib/types/data/labs/labs.constants';
import { SubmitLabOrderOutput } from 'utils/lib/types/data/labs/labs.types';
import { EXTERNAL_LAB_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { wrapHandler } from '../../../../shared/sentry';
import { ZambdaInput } from '../../../../shared/types/common';
import { assertVisitAllowsOrders } from '../../../easy-chart-shared/visit-lock';
import {
  getBundledOrderResources,
  makeOrderFormsAndDocRefs,
  makeProvenanceResourceRequest,
  OrderResourcesByOrderNumber,
} from './helpers';
import { validateRequestParameters } from './validateRequestParameters';

const ZAMBDA_NAME = 'submit-lab-order';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.log('Validating input');
  const { serviceRequestIDs, manualOrder, secrets } = validateRequestParameters(input);
  console.log('manualOrder', serviceRequestIDs, manualOrder);

  console.log('Getting token');
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  console.log('token', m2mToken);

  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const userToken = input.headers.Authorization.replace('Bearer ', '');
  const now = DateTime.now();

  console.log('getting resources needed for submit lab');
  const [currentUserResult, bundledOrdersByOrderNumberResult] = await Promise.allSettled([
    userMe(userToken, secrets),
    getBundledOrderResources(oystehr, m2mToken, serviceRequestIDs, manualOrder),
  ]);
  const currentUser = settledValueOrThrow(currentUserResult);
  const bundledOrdersByOrderNumber = settledValueOrThrow(bundledOrdersByOrderNumberResult);
  console.log('successfully retrieved resources');

  const encounterIds = new Set(
    Object.values(bundledOrdersByOrderNumber)
      .map((resources) => resources.encounter.id)
      .filter((id): id is string => !!id)
  );
  for (const encounterId of encounterIds) await assertVisitAllowsOrders(oystehr, encounterId, ZAMBDA_NAME);

  // submit to oystehr labs when NOT manual order
  const successfulBundledOrders: OrderResourcesByOrderNumber = {};
  const failedBundledOrders: { [orderNumber: string]: string } = {};
  const firstItemInBundle = Object.values(bundledOrdersByOrderNumber)[0];
  if (!firstItemInBundle)
    throw EXTERNAL_LAB_ERROR(`No resources found for these ServiceRequests: ${JSON.stringify(serviceRequestIDs)}`);
  const submitWithFriendlyId =
    externalLabOrderUsesFriendlyPatientId(firstItemInBundle.serviceRequest) &&
    !!getPatientFriendlyId(firstItemInBundle.patient);
  if (!manualOrder) {
    console.log('calling oystehr submit lab');

    const submitLabPromises = Object.entries(bundledOrdersByOrderNumber).map(async ([orderNumber, resources]) => {
      try {
        console.log('resources.isPscOrder', resources.isPscOrder);
        const params = {
          serviceRequest: resources.testDetails.map((test) => `ServiceRequest/${test.serviceRequestID}`),
          accountNumber: resources.accountNumber,
          orderNumber: orderNumber,
          useFriendlyPatientId: submitWithFriendlyId,
        };
        console.log('params being sent to oystehr submit lab', JSON.stringify(params));
        const result = await oystehr.lab.orderSubmit(params);

        const eReq: DocumentReference | undefined = result?.eRequisitionDocumentReference;
        const abn: DocumentReference | undefined = result?.abnDocumentReference;
        return {
          status: 'fulfilled',
          orderNumber,
          eReqDocumentReference: eReq,
          abnDocumentReference: abn,
          isPsc: resources.isPscOrder,
        };
      } catch (e) {
        captureException(e);
        return { status: 'rejected', orderNumber, reason: (e as Error).message };
      }
    });

    const submitLabResults = await Promise.all(submitLabPromises);

    for (const res of submitLabResults) {
      if (res.status === 'fulfilled') {
        const resources = bundledOrdersByOrderNumber[res.orderNumber];
        successfulBundledOrders[res.orderNumber] = { ...resources };
        if (res.eReqDocumentReference) {
          console.log(`eReq generated for order ${res.orderNumber} - docRef id: ${res.eReqDocumentReference.id}`);
          successfulBundledOrders[res.orderNumber].labGeneratedEReq = res.eReqDocumentReference;
        }
        if (res.abnDocumentReference) {
          console.log(`abn generated for order ${res.orderNumber} - docRef id: ${res.abnDocumentReference.id}`);
          successfulBundledOrders[res.orderNumber].abnDocRef = res.abnDocumentReference;
        }
      } else if (res.status === 'rejected') {
        console.error('rejected result', res);
        failedBundledOrders[res.orderNumber] = res.reason ?? 'Reason unknown';
      }
    }
  } else {
    Object.entries(bundledOrdersByOrderNumber).forEach(([orderNumber, resources]) => {
      successfulBundledOrders[orderNumber] = resources;
    });
  }

  // submit successful, do the fhir provenance writes
  const provenancePostRequests: BatchInputRequest<Provenance>[] = [];
  const serviceRequestPatchRequest: BatchInputRequest<ServiceRequest>[] = [];

  Object.values(successfulBundledOrders).forEach((resources) => {
    resources.testDetails.forEach((test) => {
      provenancePostRequests.push(makeProvenanceResourceRequest(now, test.serviceRequestID, currentUser));

      const serviceRequestPatchOps: Operation[] = [
        {
          op: 'replace',
          path: '/status',
          value: 'active',
        },
      ];
      if (manualOrder) {
        serviceRequestPatchOps.push({
          op: 'add',
          path: test.serviceRequest?.category ? '/category/-' : '/category',
          value: test.serviceRequest?.category
            ? { coding: [MANUAL_EXTERNAL_LAB_ORDER_CATEGORY_CODING] }
            : [{ coding: [MANUAL_EXTERNAL_LAB_ORDER_CATEGORY_CODING] }],
        });
      }
      serviceRequestPatchRequest.push(
        getPatchBinary({
          resourceType: 'ServiceRequest',
          resourceId: test.serviceRequestID,
          patchOperations: serviceRequestPatchOps,
        })
      );
    });
  });

  const requests: BatchInputRequest<FhirResource>[] = [...provenancePostRequests, ...serviceRequestPatchRequest];
  if (requests.length) {
    console.log('making fhir transaction requests');
    await oystehr?.fhir.transaction({ requests });
  } else {
    console.log('no requests to make');
  }

  const hasSuccesses = Object.keys(successfulBundledOrders).length > 0;
  // if any abn was generated its presigned url will also be included
  const orderPdfUrls = hasSuccesses
    ? await makeOrderFormsAndDocRefs(successfulBundledOrders, now, secrets, m2mToken, oystehr)
    : [];

  const hasFailures = Object.keys(failedBundledOrders).length > 0;
  const failedOrdersByOrderNumber: { [orderNumber: string]: string } | undefined = hasFailures
    ? Object.fromEntries(Object.entries(failedBundledOrders).map(([orderNumber, reason]) => [orderNumber, reason]))
    : undefined;

  const responseBody: SubmitLabOrderOutput = { orderPdfUrls, failedOrdersByOrderNumber };

  return {
    body: JSON.stringify(responseBody),
    statusCode: 200,
  };
});
