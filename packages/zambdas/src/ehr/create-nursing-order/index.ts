import { APIGatewayProxyResult } from 'aws-lambda';
import { Account, Coverage, Encounter, Location, Patient } from 'fhir/r4b';
import { PATIENT_BILLING_ACCOUNT_TYPE } from 'utils/lib/fhir/constants';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { CreateNursingOrderInputValidated } from 'utils/lib/types/data/orders/types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { makeNursingOrderTransactionRequests } from '../../shared/nursing-orders';
import { getMyPractitionerId } from '../../shared/practitioners';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { assertVisitAllowsOrders } from '../easy-chart-shared/visit-lock';
import { getPrimaryInsurance } from '../lab/shared/labs';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;

export const index = wrapHandler('create-nursing-order', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  let validatedParameters: CreateNursingOrderInputValidated;

  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    return {
      statusCode: 400,
      body: JSON.stringify({
        message: `Invalid request parameters. ${error.message || error}`,
      }),
    };
  }

  const { userToken, secrets, encounterId, notes } = validatedParameters;

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  await assertVisitAllowsOrders(oystehr, encounterId, 'create-nursing-order');

  const encounterResourcesRequest = async (): Promise<(Encounter | Patient | Location | Coverage | Account)[]> =>
    (
      await oystehr.fhir.search({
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
            value: 'Encounter:location',
          },
          {
            name: '_revinclude:iterate',
            value: 'Coverage:patient',
          },
          {
            name: '_revinclude:iterate',
            value: 'Account:patient',
          },
        ],
      })
    ).unbundle() as (Encounter | Patient | Location | Coverage | Account)[];

  const userPractitionerIdRequest = async (): Promise<string> => {
    try {
      return await getMyPractitionerId(userToken, secrets);
    } catch {
      throw Error('Resource configuration error - user creating this order must have a Practitioner resource linked');
    }
  };

  const [encounterResources, userPractitionerId] = await Promise.all([
    encounterResourcesRequest(),
    userPractitionerIdRequest(),
  ]);

  const {
    encounterSearchResults,
    coverageSearchResults,
    accountSearchResults,
    patientsSearchResults,
    locationsSearchResults,
  } = encounterResources.reduce(
    (acc, resource) => {
      if (resource.resourceType === 'Encounter') acc.encounterSearchResults.push(resource as Encounter);
      if (resource.resourceType === 'Patient') acc.patientsSearchResults.push(resource as Patient);
      if (resource.resourceType === 'Location') acc.locationsSearchResults.push(resource as Location);

      if (resource.resourceType === 'Coverage' && resource.status === 'active')
        acc.coverageSearchResults.push(resource as Coverage);

      if (
        resource.resourceType === 'Account' &&
        resource.status === 'active' &&
        resource.type?.coding?.some(
          (coding) =>
            coding.code === PATIENT_BILLING_ACCOUNT_TYPE?.coding?.[0].code &&
            coding.system === PATIENT_BILLING_ACCOUNT_TYPE?.coding?.[0].system
        )
      )
        acc.accountSearchResults.push(resource as Account);

      return acc;
    },
    {
      encounterSearchResults: [] as Encounter[],
      patientsSearchResults: [] as Patient[],
      coverageSearchResults: [] as Coverage[],
      accountSearchResults: [] as Account[],
      locationsSearchResults: [] as Location[],
    }
  );

  const encounter = (() => {
    const targetEncounter = encounterSearchResults.find((encounter) => encounter.id === encounterId);
    if (!targetEncounter) throw Error('Encounter not found');
    return targetEncounter;
  })();

  const patient = (() => {
    if (patientsSearchResults.length !== 1) {
      throw Error(`Patient not found, results contain ${patientsSearchResults.length} patients`);
    }
    return patientsSearchResults[0];
  })();

  const account = (() => {
    if (accountSearchResults.length !== 1) {
      throw Error(`Account not found, results contain ${accountSearchResults.length} accounts`);
    }
    return accountSearchResults[0];
  })();

  const attendingPractitionerId = (() => {
    const practitionerId = getAttendingPractitionerId(encounter);

    if (!practitionerId)
      throw INVALID_INPUT_ERROR('This visit has no attending provider assigned, so a nursing order cannot be created');
    return practitionerId;
  })();

  const coverage = getPrimaryInsurance(account, coverageSearchResults);

  const location: Location | undefined = locationsSearchResults[0];

  const transactionResponse = await oystehr.fhir.transaction({
    requests: makeNursingOrderTransactionRequests({
      encounterId,
      patientId: patient.id!,
      patientName: getFullestAvailableName(patient) ?? '',
      attendingPractitionerId,
      createdByPractitionerId: userPractitionerId,
      notes,
      locationId: location?.id,
      coverageId: coverage?.id,
    }),
  });

  if (!transactionResponse.entry?.every((entry) => entry.response?.status[0] === '2')) {
    throw Error('Error creating nursing order in transaction');
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      transactionResponse,
    }),
  };
});
