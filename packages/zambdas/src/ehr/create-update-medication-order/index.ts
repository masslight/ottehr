import Oystehr, { BatchInput, BatchInputRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import { Operation } from 'fast-json-patch';
import {
  CodeableConcept,
  Encounter,
  FhirResource,
  Medication,
  MedicationAdministration,
  MedicationRequest,
  MedicationStatement,
  Patient,
  ServiceRequest,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { getEncounterLocationId } from 'utils/lib/fhir/encounter';
import {
  getMedicationFromMA,
  getMedicationName,
  getMedicationTypeCode,
  getNdcCodeFromMedication,
  mapFhirToOrderStatus,
  mapOrderStatusToFhir,
  searchMedicationLocation,
  searchRouteByCode,
} from 'utils/lib/fhir/medication-administration';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { createCancellationTagOperations } from 'utils/lib/helpers/cancellation-meta.helper';
import { replaceOperation } from 'utils/lib/helpers/operations';
import {
  IN_HOUSE_CONTAINED_MEDICATION_ID,
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_DISPENSABLE_DRUG_ID,
} from 'utils/lib/types/api/medication-administration.constants';
import {
  inHouseMedicationsMedicationApplianceRoutes,
  MedicationData,
  MedicationInteractions,
  MedicationOrderStatusesType,
  OrderPackage,
  UpdateMedicationOrderInput,
} from 'utils/lib/types/api/medication-administration.types';
import { VITALS_RECHECK_NURSING_ORDER_NOTE } from 'utils/lib/types/data/orders/constants';
import { FHIR_RESOURCE_NOT_FOUND_CUSTOM, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { createBillingClient } from '../../billing/shared';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { makeProcedureResource } from '../../shared/chart-data';
import { fhirValidationErrorToApiError } from '../../shared/errors';
import { assertDefined, createClinicalOystehrClient } from '../../shared/helpers';
import { makeOrderDeleteRequests, makePendingRecheckCancelRequests } from '../../shared/medication-order-delete';
import { makeNursingOrderTransactionRequests } from '../../shared/nursing-orders';
import { getMyPractitionerId } from '../../shared/practitioners';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { assertVisitAllowsOrders } from '../easy-chart-shared/visit-lock';
import {
  createMedicationAdministrationResource,
  createMedicationRequest,
  createMedicationStatementResource,
} from './fhir-resources-creation';
import {
  createMedicationCopy,
  getEncounterIdFromMA,
  getMedicationById,
  shouldCreateVitalsRecheckNursingOrder,
  syncInventoryForOrder,
  updateMedicationAdministrationData,
  validateAdministrationLocation,
  validateNdcFormat,
  validateProviderAccess,
} from './helpers';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'create-update-medication-order';
const statusesToCreateAdditionalCptCodes: MedicationOrderStatusesType[] = ['administered', 'administered-partly'];

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);
  const userToken = input.headers.Authorization.replace('Bearer ', '') as string;
  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  console.log('Created zapToken, fhir and clients.');

  const billingOystehr = createBillingClient(m2mToken, validatedParameters.secrets);
  let response: Awaited<ReturnType<typeof performEffect>>;
  try {
    const validatedInput = await complexValidation(oystehr, validatedParameters, userToken);
    response = await performEffect(oystehr, billingOystehr, validatedParameters, validatedInput);
  } catch (error) {
    throw fhirValidationErrorToApiError(error) ?? error;
  }
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

interface MedicationOrderValidationOutput {
  practitionerId: string;
  orderResources: OrderPackage | undefined;
}

async function complexValidation(
  oystehr: Oystehr,
  params: UpdateMedicationOrderInput & Pick<ZambdaInput, 'secrets'>,
  userToken: string
): Promise<MedicationOrderValidationOutput> {
  const { orderId, orderData, newStatus } = params;
  const [practitionerIdResult, orderResourcesResult] = await Promise.allSettled([
    getMyPractitionerId(userToken, params.secrets),
    orderId && (orderData || newStatus) ? getOrderResources(oystehr, orderId) : undefined,
  ]);
  return {
    practitionerId: settledValueOrThrow(practitionerIdResult),
    orderResources: settledValueOrThrow(orderResourcesResult),
  };
}

const requireOrderResources = (orderResources: OrderPackage | undefined): OrderPackage => {
  if (!orderResources) throw new Error('Order resources were not loaded for this order');
  return orderResources;
};

async function performEffect(
  oystehr: Oystehr,
  billingOystehr: Oystehr,
  params: UpdateMedicationOrderInput,
  { practitionerId: practitionerIdCalledZambda, orderResources: loadedOrderResources }: MedicationOrderValidationOutput
): Promise<any> {
  const { orderId, newStatus, orderData } = params;
  if (!orderId && orderData?.encounterId) {
    await assertVisitAllowsOrders(oystehr, orderData.encounterId, ZAMBDA_NAME);
  }
  if (orderId && orderData && newStatus !== 'cancelled') {
    const orderResources = requireOrderResources(loadedOrderResources);
    await assertStoredOrderVisitAllowsOrders(oystehr, orderResources.medicationAdministration, orderData.encounterId);
    // Captured before updateOrder writes the new status, so the vitals re-check can tell a real
    // transition into "administered" from a re-save of an already-administered order.
    const previousStatus = mapFhirToOrderStatus(orderResources.medicationAdministration);
    await updateOrder(oystehr, orderResources, newStatus, orderData, params.interactions, practitionerIdCalledZambda);

    const encounterIdFromMA = orderData.encounterId ?? getEncounterIdFromMA(orderResources.medicationAdministration);
    const [syncResult, followUpResult] = await Promise.allSettled([
      syncInventoryForOrder(oystehr, orderId, practitionerIdCalledZambda, orderResources.medicationAdministration),
      (async () => {
        if (encounterIdFromMA && newStatus) {
          const [cptCodesResult, vitalsRecheckResult] = await Promise.allSettled([
            manageAdditionalCptCodesForOrder(
              oystehr,
              encounterIdFromMA,
              newStatus,
              orderResources.medicationAdministration,
              orderData.cptCodes
            ),
            createVitalsRecheckNursingOrderIfNeeded(
              oystehr,
              encounterIdFromMA,
              previousStatus,
              newStatus,
              orderResources,
              orderData,
              practitionerIdCalledZambda
            ),
          ]);
          settledValueOrThrow(cptCodesResult);
          settledValueOrThrow(vitalsRecheckResult);
        } else console.log('Manage additional CPT codes for order was skipped because no encounterId was found in MA');
      })(),
    ]);
    settledValueOrThrow(syncResult);
    settledValueOrThrow(followUpResult);

    return {
      message: 'Order was updated successfully',
      id: orderId,
    };
  } else if (orderId && newStatus) {
    const orderResources = requireOrderResources(loadedOrderResources);
    if (newStatus !== 'cancelled') {
      await assertStoredOrderVisitAllowsOrders(oystehr, orderResources.medicationAdministration);
    }
    const { retainedCptCodes, billingReviewRequired } = await changeOrderStatus(
      oystehr,
      billingOystehr,
      orderResources,
      newStatus,
      practitionerIdCalledZambda
    );

    const encounterIdFromMA = getEncounterIdFromMA(orderResources.medicationAdministration);
    const [syncResult, cptCodesResult] = await Promise.allSettled([
      syncInventoryForOrder(oystehr, orderId, practitionerIdCalledZambda, orderResources.medicationAdministration),
      (async () => {
        if (encounterIdFromMA) {
          await manageAdditionalCptCodesForOrder(
            oystehr,
            encounterIdFromMA,
            newStatus,
            orderResources.medicationAdministration
          );
        } else console.log('Manage additional CPT codes for order was skipped because no encounterId was found in MA');
      })(),
    ]);
    settledValueOrThrow(syncResult);
    settledValueOrThrow(cptCodesResult);

    return {
      message: 'Order status was changed successfully',
      id: orderId,
      retainedCptCodes,
      billingReviewRequired,
    };
  } else if (orderData) {
    const medicationAdministrationId = await createOrder(
      oystehr,
      orderData,
      params.interactions,
      practitionerIdCalledZambda
    );
    return {
      message: 'Order was created successfully',
      id: medicationAdministrationId,
    };
  }
  return { message: 'No action was made because no orderId or orderData was provided' };
}

async function assertStoredOrderVisitAllowsOrders(
  oystehr: Oystehr,
  medicationAdministration: MedicationAdministration,
  requestedEncounterId?: string
): Promise<void> {
  const storedEncounterId = getEncounterIdFromMA(medicationAdministration);
  if (storedEncounterId && requestedEncounterId && requestedEncounterId !== storedEncounterId) {
    throw INVALID_INPUT_ERROR("The order belongs to a different visit, so it can't be moved to another encounter");
  }
  const encounterId = storedEncounterId ?? requestedEncounterId;
  if (encounterId) await assertVisitAllowsOrders(oystehr, encounterId, ZAMBDA_NAME);
}

async function updateOrder(
  oystehr: Oystehr,
  orderResources: OrderPackage,
  newStatus: MedicationOrderStatusesType | undefined,
  orderData: MedicationData,
  interactions: MedicationInteractions | undefined,
  practitionerIdCalledZambda: string
): Promise<any> {
  console.log('updateOrder');

  const currentStatus = mapFhirToOrderStatus(orderResources.medicationAdministration);
  if (currentStatus === 'cancelled' && newStatus)
    throw INVALID_INPUT_ERROR(`Can't change status of a cancelled order. Current status is: ${currentStatus}`);
  console.log(`Current order status is: ${currentStatus}`);

  if (newStatus) validateProviderAccess(orderData, newStatus, orderResources, practitionerIdCalledZambda);

  const existingMedicationCopy = getMedicationFromMA(orderResources.medicationAdministration);
  validateNdcFormat(orderData.ndc, existingMedicationCopy && getNdcCodeFromMedication(existingMedicationCopy));
  let newMedicationCopy: Medication | undefined;
  if (orderData?.medicationId && orderData?.medicationId !== IN_HOUSE_CONTAINED_MEDICATION_ID) {
    console.log('Creating new copy for order');
    const inventoryMedication = await getMedicationById(oystehr, orderData?.medicationId);
    newMedicationCopy = createMedicationCopy(inventoryMedication, orderData);
  } else if (existingMedicationCopy) {
    console.log('Updating existing copy for order');
    // during copy process we also update lotNumber, expDate etc.
    newMedicationCopy = createMedicationCopy(existingMedicationCopy, orderData, newStatus);
  }

  const transactionRequests: BatchInputRequest<FhirResource>[] = [];
  console.log(
    `Updating MedicationAdministration, orderData present: ${Boolean(orderData)}, newMedicationCopy present: ${Boolean(
      newMedicationCopy
    )}, newStatus: ${newStatus}`
  );
  let updatedMedicationAdministration: MedicationAdministration | undefined = undefined;
  const medicationAdministrationPatchOperations: Operation[] = [];
  if (orderData && newMedicationCopy) {
    updatedMedicationAdministration = updateMedicationAdministrationData({
      orderData,
      orderResources,
      administeredProviderId: newStatus !== undefined ? practitionerIdCalledZambda : undefined,
      orderedByProviderId: orderData.providerId,
      medicationResource: newMedicationCopy,
      newStatus,
    });
  }

  validateAdministrationLocation(newStatus, updatedMedicationAdministration ?? orderResources.medicationAdministration);

  if (currentStatus && newStatus) {
    if (updatedMedicationAdministration) {
      updatedMedicationAdministration.status = mapOrderStatusToFhir(newStatus);
    } else {
      medicationAdministrationPatchOperations.push(replaceOperation('/status', mapOrderStatusToFhir(newStatus)));
    }

    if (newStatus === 'administered' || newStatus === 'administered-partly') {
      if (!newMedicationCopy)
        throw INVALID_INPUT_ERROR(`Can't create MedicationStatement for order, no Medication copy.`);

      const erxDataFromMedication = newMedicationCopy.code?.coding?.find(
        (code) => code.system === MEDICATION_DISPENSABLE_DRUG_ID
      );

      if (!erxDataFromMedication)
        throw INVALID_INPUT_ERROR(
          `Can't create MedicationStatement for order, Medication resource doesn't have coding with ERX data in it`
        );

      const medicationCodeableConcept: CodeableConcept = {
        coding: [{ ...erxDataFromMedication, display: getMedicationName(newMedicationCopy) }],
      };

      const { effectiveDateTime } = orderData || {};
      transactionRequests.push({
        method: 'POST',
        url: `/MedicationStatement`,
        // effective date time for MedicationAdministration is date of creation,
        // and effective date time for MedicationStatement is date of medication was given/taken
        resource: createMedicationStatementResource(
          orderResources.medicationAdministration,
          medicationCodeableConcept,
          {
            effectiveDateTime,
          }
        ),
      });
    }
  }

  if (interactions && newMedicationCopy) {
    if (orderResources.medicationRequest == null) {
      const medicationRequestFullUrl = 'urn:uuid:' + randomUUID();
      transactionRequests.push({
        method: 'POST',
        url: `/MedicationRequest`,
        fullUrl: medicationRequestFullUrl,
        resource: createMedicationRequest(orderData, interactions, newMedicationCopy),
      });
      if (updatedMedicationAdministration) {
        updatedMedicationAdministration.request = {
          reference: medicationRequestFullUrl,
        };
      } else {
        replaceOperation('/request', {
          reference: medicationRequestFullUrl,
        });
      }
    } else {
      transactionRequests.push({
        method: 'PUT',
        url: `/MedicationRequest/${orderResources.medicationRequest.id}`,
        resource: {
          ...createMedicationRequest(orderData, interactions, newMedicationCopy),
          id: orderResources.medicationRequest.id,
        },
      });
    }
  }

  if (updatedMedicationAdministration) {
    transactionRequests.push({
      method: 'PUT',
      url: `/MedicationAdministration/${updatedMedicationAdministration.id}`,
      resource: updatedMedicationAdministration,
    });
  }
  if (medicationAdministrationPatchOperations.length > 0) {
    transactionRequests.push(
      getPatchBinary({
        resourceType: 'MedicationAdministration',
        resourceId: orderResources.medicationAdministration.id!,
        patchOperations: medicationAdministrationPatchOperations,
      })
    );
  }

  console.log('Transaction requests: ', JSON.stringify(transactionRequests));
  const transactionResult = await oystehr.fhir.transaction({ requests: transactionRequests });

  console.log('Transaction result: ', JSON.stringify(transactionResult));
}

async function createOrder(
  oystehr: Oystehr,
  orderData: MedicationData,
  interactions: MedicationInteractions | undefined,
  practitionerIdCalledZambda: string
): Promise<string | undefined> {
  console.log('createOrder');

  if (!orderData.medicationId) throw INVALID_INPUT_ERROR('No "medicationId" provided');
  validateNdcFormat(orderData.ndc);
  const inventoryMedication = await getMedicationById(oystehr, orderData.medicationId);
  if (inventoryMedication && getMedicationTypeCode(inventoryMedication) !== INVENTORY_MEDICATION_TYPE_CODE) {
    throw INVALID_INPUT_ERROR(
      `Medication with id ${orderData.medicationId} is not medication inventory item, can't copy that resource`
    );
  }
  const medicationCopy = createMedicationCopy(inventoryMedication, orderData);
  console.log(`Created medication copy: ${getMedicationName(medicationCopy)}`);

  const routeCoding = searchRouteByCode(orderData.route, inHouseMedicationsMedicationApplianceRoutes);
  if (!routeCoding) throw INVALID_INPUT_ERROR(`No medication appliance route was found for code: ${orderData.route}`);
  const locationCoding = orderData.location
    ? searchMedicationLocation(orderData.location.code, orderData.location.name)
    : undefined;
  if (orderData.location && !locationCoding)
    throw INVALID_INPUT_ERROR(
      `No location found with code/name provided: ${orderData.location.code} / ${orderData.location.name}`
    );

  const medicationRequestToCreate = createMedicationRequest(orderData, interactions, medicationCopy);
  const medicationRequestFullUrl = 'urn:uuid:' + randomUUID();
  const medicationAdministrationToCreate = createMedicationAdministrationResource({
    orderData,
    status: mapOrderStatusToFhir('pending'),
    route: routeCoding,
    location: locationCoding,
    createdProviderId: practitionerIdCalledZambda,
    orderedByProviderId: orderData.providerId, // NEW: add initial provider to history
    dateTimeCreated: DateTime.now().toISO(),
    medicationResource: medicationCopy,
  });
  medicationAdministrationToCreate.request = {
    reference: medicationRequestFullUrl,
  };

  const transactionRequests: BatchInput<FhirResource> = {
    requests: [
      {
        method: 'POST',
        fullUrl: medicationRequestFullUrl,
        url: '/MedicationRequest',
        resource: medicationRequestToCreate,
      },
      {
        method: 'POST',
        url: '/MedicationAdministration',
        resource: medicationAdministrationToCreate,
      },
    ],
  };
  console.log('Transaction input: ', JSON.stringify(transactionRequests));

  const transactionResult = await oystehr.fhir.transaction(transactionRequests);
  console.log('Transaction result: ', JSON.stringify(transactionResult));

  return transactionResult.entry?.find((entry) => entry?.resource?.resourceType === 'MedicationAdministration')
    ?.resource?.id;
}

async function changeOrderStatus(
  oystehr: Oystehr,
  billingOystehr: Oystehr,
  pkg: OrderPackage,
  newStatus: MedicationOrderStatusesType,
  practitionerId: string
): Promise<{ retainedCptCodes: string[]; billingReviewRequired: boolean }> {
  console.log(`Changing status to: ${newStatus}`);

  if (newStatus === 'cancelled' && mapFhirToOrderStatus(pkg.medicationAdministration) === 'cancelled') {
    console.log(`Order ${pkg.medicationAdministration.id} is already cancelled, nothing to change`);
    return { retainedCptCodes: [], billingReviewRequired: false };
  }

  let operations: Operation[] = [];

  // If cancelling, save the previous status for potential restoration
  if (newStatus === 'cancelled') {
    const currentStatusFhir = pkg.medicationAdministration.status;
    const currentStatus = mapFhirToOrderStatus(pkg.medicationAdministration);
    console.log(`Saving previous status '${currentStatus}' (FHIR: '${currentStatusFhir}') for potential restoration`);
    operations = createCancellationTagOperations(currentStatusFhir, pkg.medicationAdministration.meta);
  }

  operations.push(replaceOperation('/status', mapOrderStatusToFhir(newStatus)));

  const transactionRequests: BatchInputRequest<FhirResource>[] = [];

  transactionRequests.push(
    getPatchBinary({
      resourceType: 'MedicationAdministration',
      resourceId: pkg.medicationAdministration.id!,
      patchOperations: operations,
    })
  );

  let retainedCptCodes: string[] = [];
  let billingReviewRequired = false;
  if (newStatus === 'cancelled') {
    const [cleanup, recheckCancelRequests] = await Promise.all([
      makeOrderDeleteRequests(oystehr, billingOystehr, pkg.medicationAdministration),
      makePendingRecheckCancelRequests(oystehr, pkg.medicationAdministration, practitionerId),
    ]);
    transactionRequests.push(...cleanup.requests, ...recheckCancelRequests);
    retainedCptCodes = cleanup.retainedCptCodes;
    billingReviewRequired = cleanup.billingReviewRequired;
  }

  await oystehr.fhir.transaction({ requests: transactionRequests });

  return { retainedCptCodes, billingReviewRequired };
}

async function getOrderResources(oystehr: Oystehr, orderId: string): Promise<OrderPackage> {
  console.log(`Getting order resources for orderId: ${orderId}`);
  const bundle = await oystehr.fhir.search({
    resourceType: 'MedicationAdministration',
    params: [
      {
        name: '_id',
        value: orderId,
      },
      {
        name: '_include',
        value: 'MedicationAdministration:subject',
      },
      {
        name: '_revinclude',
        value: 'MedicationStatement:part-of',
      },
      {
        name: '_include',
        value: 'MedicationAdministration:request',
      },
    ],
  });
  const resources = bundle.unbundle();
  const medicationAdministration = resources.find(
    (res) => res.resourceType === 'MedicationAdministration'
  ) as MedicationAdministration;
  if (!medicationAdministration)
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No medicationAdministration was found with id ${orderId}`);
  const patient = resources.find((res) => res.resourceType === 'Patient') as Patient;
  if (!patient)
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No patient was found for medicationAdministration with id ${orderId}`);
  const medicationStatement = resources.find(
    (res) => res.resourceType === 'MedicationStatement'
  ) as MedicationStatement;

  const medicationRequestId = getIdFromReference(medicationAdministration.request?.reference);
  const medicationRequest = resources.find(
    (resource) => resource.resourceType === 'MedicationRequest' && resource.id === medicationRequestId
  ) as MedicationRequest;

  console.log('MedicationAdministration id: ', medicationAdministration.id);
  console.log('MedicationStatement id: ', medicationStatement?.id);
  console.log('MedicationRequest id: ', medicationRequest?.id);

  return {
    medicationAdministration,
    medicationStatement,
    medicationRequest,
    patient,
  };
}

/**
 * Administering an IV-route in-house medication order has to prompt the clinician to re-take vitals, so
 * this raises a nursing order saying so onto the encounter (it then surfaces on the tracking board and
 * the Nursing Orders tab). Best-effort by design: a failure here is logged and swallowed rather than
 * failing the administration that already succeeded, mirroring manageAdditionalCptCodesForOrder.
 */
async function createVitalsRecheckNursingOrderIfNeeded(
  oystehr: Oystehr,
  encounterId: string,
  previousStatus: MedicationOrderStatusesType | undefined,
  newStatus: MedicationOrderStatusesType,
  orderResources: OrderPackage,
  orderData: MedicationData,
  administeredByPractitionerId: string
): Promise<void> {
  try {
    const { medicationAdministration, patient } = orderResources;
    if (!shouldCreateVitalsRecheckNursingOrder({ previousStatus, newStatus, orderData, medicationAdministration })) {
      console.log('Vitals re-check nursing order not required for this update');
      return;
    }

    const medicationAdministrationReference = `MedicationAdministration/${assertDefined(
      medicationAdministration.id,
      'MedicationAdministration.id'
    )}`;

    const [existingNursingOrders, encounters] = await Promise.all([
      oystehr.fhir.search<ServiceRequest>({
        resourceType: 'ServiceRequest',
        params: [
          { name: 'encounter', value: `Encounter/${encounterId}` },
          { name: '_tag', value: `${PRIVATE_EXTENSION_BASE_URL}/order-type-tag|nursing order` },
        ],
      }),
      oystehr.fhir.search<Encounter>({
        resourceType: 'Encounter',
        params: [{ name: '_id', value: encounterId }],
      }),
    ]);

    const alreadyRaised = existingNursingOrders
      .unbundle()
      .some(
        (serviceRequest) =>
          serviceRequest.supportingInfo?.some((info) => info.reference === medicationAdministrationReference)
      );
    if (alreadyRaised) {
      console.log(`Vitals re-check nursing order already exists for ${medicationAdministrationReference}, skipping`);
      return;
    }

    const encounter = encounters.unbundle().find((res) => res.id === encounterId);
    if (!encounter) {
      console.log(`No Encounter ${encounterId} found, skipping vitals re-check nursing order`);
      return;
    }

    // ServiceRequest.requester is not surfaced in the nursing orders UI (the ordering physician is read
    // from the create-order Provenance agent), so falling back to the administering practitioner keeps a
    // clinically important prompt rather than dropping it when the encounter has no attender yet.
    const attendingPractitionerId = getAttendingPractitionerId(encounter) ?? administeredByPractitionerId;

    const transactionResponse = await oystehr.fhir.transaction({
      requests: makeNursingOrderTransactionRequests({
        encounterId,
        patientId: assertDefined(patient.id, 'Patient.id'),
        patientName: getFullestAvailableName(patient) ?? '',
        attendingPractitionerId,
        createdByPractitionerId: administeredByPractitionerId,
        notes: VITALS_RECHECK_NURSING_ORDER_NOTE,
        locationId: getEncounterLocationId(encounter),
        supportingInfoReferences: [medicationAdministrationReference],
      }),
    });

    if (!transactionResponse.entry?.every((entry) => entry.response?.status[0] === '2')) {
      throw new Error('Error creating vitals re-check nursing order in transaction');
    }
    console.log(`Created vitals re-check nursing order for ${medicationAdministrationReference}`);
  } catch (e) {
    console.log('Error in createVitalsRecheckNursingOrderIfNeeded: ', e, JSON.stringify(e));
    captureException(e);
  }
}

async function manageAdditionalCptCodesForOrder(
  oystehr: Oystehr,
  encounterId: string,
  medicationStatus: MedicationOrderStatusesType,
  medicationAdministration: MedicationAdministration,
  cptCodes?: { code: string; display: string }[]
): Promise<void> {
  try {
    console.log(`Managing additional CPT codes for order with status: ${medicationStatus}`);

    if (!statusesToCreateAdditionalCptCodes.includes(medicationStatus)) return;

    let orderCptCodes: { code: string; display: string }[] = cptCodes ?? [];
    if (!cptCodes) {
      // Read CPT codes from the MedicationAdministration extension — this is the
      // single source of truth for the order's CPT codes. It includes auto-populated
      // codes from the Medication resource (inventory defaults) plus any user edits.
      const cptExt = medicationAdministration.extension?.find(
        (ext) => ext.url === 'https://fhir.ottehr.com/Extension/medication-cpt-codes'
      );
      if (cptExt?.valueString) {
        try {
          orderCptCodes = JSON.parse(cptExt.valueString) as { code: string; display: string }[];
        } catch (e) {
          console.log('Failed to parse CPT codes extension', e, JSON.stringify(e));
          captureException(e);
        }
      }
    }

    if (orderCptCodes.length === 0) {
      console.log('No CPT codes on this order, skipping Procedure creation');
      return;
    }

    console.log('Adding CPT codes to chart data from order');
    const patientId = assertDefined(
      medicationAdministration.subject.reference?.replace('Patient/', ''),
      'MedicationAdministration.subject.reference'
    );
    const partOfRef = `MedicationAdministration/${medicationAdministration.id}`;

    console.log('CPT codes to create as Procedures: ', orderCptCodes.map((c) => c.code).join(', '));
    const requests: BatchInputRequest<FhirResource>[] = orderCptCodes.map((cptCode) => ({
      method: 'POST',
      url: '/Procedure',
      resource: makeProcedureResource(encounterId, patientId, cptCode, 'cpt-code', partOfRef),
    }));

    await oystehr.fhir.transaction({ requests });
    console.log(`Created ${requests.length} Procedure resources for medication administration`);
  } catch (e) {
    console.log('Error in manageAdditionalCptCodesForOrder: ', e, JSON.stringify(e));
    captureException(e);
  }
}
