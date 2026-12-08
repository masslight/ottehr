import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, CoverageEligibilityRequest, CoverageEligibilityResponse } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { ELIGIBILITY_FAILED_REASON_META_TAG, ELIGIBILITY_FAILED_REASONS } from 'utils/lib/telemed/constants';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { InsuranceCheckStatusWithDate } from 'utils/lib/types/data/telemed/eligibility.types';
import { FHIR_RESOURCE_NOT_FOUND, NO_READ_ACCESS_TO_PATIENT_ERROR } from 'utils/lib/types/errors';
import { getUser, userHasAccessToPatient } from '../../shared/auth';
import { getAuth0Token } from '../../shared/getAuth0Token';
import { lambdaResponse } from '../../shared/lambda';
import { wasRefused, watchResponseStatus } from '../../shared/response-status';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import {
  coverageHasCustomInsuranceOrgPayor,
  getPayorRef,
  makeCoverageEligibilityRequest,
  parseEligibilityCheckResponsePromiseResult,
  performEligibilityCheck,
} from './helpers';
import { prevalidationHandler } from './prevalidation-handler';
import { complexInsuranceValidation, validateRequestParameters } from './validation';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;

export const index = wrapHandler('get-eligibility', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  let primary: InsuranceCheckStatusWithDate | undefined;
  let secondary: InsuranceCheckStatusWithDate | undefined;
  console.group('validateRequestParameters');
  let validatedParameters: ReturnType<typeof validateRequestParameters>;
  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    console.error(error);
    return lambdaResponse(400, { message: error.message });
  }
  const validatedParams = validatedParameters;
  const { secrets } = validatedParams;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  if (!oystehrToken) {
    console.log('getting token');
    oystehrToken = await getAuth0Token(secrets);
  } else {
    console.log('already have token');
  }

  console.group('createOystehrClient');
  const apiUrl = getSecret(SecretsKeys.PROJECT_API, secrets);
  const oystehr = createOystehrClient(
    oystehrToken,
    getSecret(SecretsKeys.FHIR_API, secrets),
    getSecret(SecretsKeys.PROJECT_API, secrets)
  );
  console.groupEnd();
  console.debug('createOystehrClient success');

  const authorization = input.headers?.Authorization;
  if (!authorization) {
    throw NO_READ_ACCESS_TO_PATIENT_ERROR;
  }
  const user = await getUser(authorization.replace('Bearer ', ''), secrets);
  if (!(await userHasAccessToPatient(user, validatedParams.patientId, oystehr))) {
    throw NO_READ_ACCESS_TO_PATIENT_ERROR;
  }

  const complexInput = await complexInsuranceValidation(validatedParams, oystehr);

  if (complexInput.type === 'prevalidation') {
    console.log('prevalidation path...');
    const result = await prevalidationHandler(
      { ...complexInput, apiUrl, accessToken: oystehrToken, secrets: secrets },
      oystehr
    );
    console.log('prevalidation primary', JSON.stringify(result.primary));
    console.log('prevalidation secondary', JSON.stringify(result.secondary));
    primary = result.primary;
    secondary = result.secondary;
  } else {
    const { appointmentId, appointment, patientId, billingProvider, coverageResources, coverageToCheck, servicedDate } =
      complexInput;
    const { coverages, insuranceOrgs } = coverageResources;

    // coverages is an object with keys "primary" and "secondary", which are the same values coverageToCheck can take on
    const coverageToUse = coverages[coverageToCheck];

    if (!coverageToUse) {
      throw FHIR_RESOURCE_NOT_FOUND('Coverage');
    }

    if (coverageHasCustomInsuranceOrgPayor(coverageToUse)) {
      const notChecked = {
        status: InsuranceEligibilityCheckStatus.eligibilityNotChecked,
        dateISO: DateTime.now().toISO(),
      };
      console.log(`Coverage/${coverageToUse.id} is paid by a custom insurance organization; eligibility not checked`);
      return lambdaResponse(200, coverageToCheck === 'primary' ? { primary: notChecked } : { secondary: notChecked });
    }

    const payorReference = getPayorRef(coverageToUse, insuranceOrgs);

    if (!payorReference) {
      throw new Error('Payor reference not found');
    }

    // create a CER resource
    const CER = makeCoverageEligibilityRequest({
      coverageReference: `Coverage/${coverageToUse.id}`,
      payorReference: payorReference,
      providerReference: billingProvider,
      patientReference: `Patient/${patientId}`,
      servicedDate,
    });

    const coverageEligibilityRequest = await oystehr.fhir.create<CoverageEligibilityRequest>(CER);

    const projectApiURL = getSecret(SecretsKeys.PROJECT_API, secrets);

    let tagProps: Omit<TagAppointmentWithEligibilityFailureReasonParameters, 'reason'> | undefined;
    if (appointment && appointmentId) {
      tagProps = {
        appointment,
        appointmentId,
        oystehr,
      };
    }

    console.log('coverageToCheck', coverageToCheck);

    const eligibilityCheckResult = await performEligibilityCheckAndReturnStatus(
      coverageEligibilityRequest.id,
      projectApiURL,
      tagProps
    );

    if (coverageToCheck === 'primary') {
      primary = eligibilityCheckResult;
      secondary = undefined;
    } else {
      secondary = eligibilityCheckResult;
      primary = undefined;
    }
  }
  return lambdaResponse(200, { primary, secondary });
});

const performEligibilityCheckAndReturnStatus = async (
  coverageEligibilityRequestId: string | undefined,
  projectApiURL: string,
  tagProps?: Omit<TagAppointmentWithEligibilityFailureReasonParameters, 'reason'>
): Promise<InsuranceCheckStatusWithDate> => {
  console.log('coverageEligibilityRequestId', coverageEligibilityRequestId);
  console.log('projectApiURL', projectApiURL, coverageEligibilityRequestId);
  const notChecked = (): InsuranceCheckStatusWithDate => ({
    status: InsuranceEligibilityCheckStatus.eligibilityNotChecked,
    dateISO: new Date().toISOString(),
  });
  if (!coverageEligibilityRequestId) {
    // There is no request to check. One sent without its id could only be refused.
    console.error('eligibility check service failure reason: the CoverageEligibilityRequest has no id');
    return notChecked();
  }

  const responses = watchResponseStatus();
  let response: CoverageEligibilityResponse;
  try {
    response = await performEligibilityCheck(
      coverageEligibilityRequestId,
      projectApiURL,
      oystehrToken,
      responses.fetch
    );
  } catch (error) {
    // A check that was never answered fails the request; one the service refused is a check not made.
    if (!wasRefused(responses.status())) throw error;
    console.error('eligibility check service failure reason: ', JSON.stringify(error, null, 2));
    return notChecked();
  }
  return checkEligibility({ eligibilityCheckResponse: response, tagProps });
};

const checkEligibility = async ({
  eligibilityCheckResponse,
  tagProps,
}: {
  eligibilityCheckResponse: CoverageEligibilityResponse;
  tagProps?: Omit<TagAppointmentWithEligibilityFailureReasonParameters, 'reason'>;
}): Promise<InsuranceCheckStatusWithDate> => {
  const res = parseEligibilityCheckResponsePromiseResult({ status: 'fulfilled', value: eligibilityCheckResponse });
  if (res.status === InsuranceEligibilityCheckStatus.eligibilityConfirmed) {
    return res;
  }
  if (res.status === InsuranceEligibilityCheckStatus.eligibilityCheckNotSupported) {
    console.log('Payer does not support real-time eligibility. Bypassing.');
    if (tagProps?.appointment && tagProps?.appointmentId) {
      await tagAppointmentWithEligibilityFailureReason({
        ...tagProps,
        reason: ELIGIBILITY_FAILED_REASONS.realTimeEligibilityUnsupported,
      });
    }
    return res;
  }
  if (res.status === InsuranceEligibilityCheckStatus.eligibilityNotChecked) {
    if (tagProps?.appointment && tagProps?.appointmentId) {
      await tagAppointmentWithEligibilityFailureReason({
        ...tagProps,
        reason: ELIGIBILITY_FAILED_REASONS.apiFailure,
      });
    }
  }

  return res;
};

interface TagAppointmentWithEligibilityFailureReasonParameters {
  appointment: Appointment;
  appointmentId: string;
  oystehr: Oystehr;
  reason: string;
}
// todo: not sure putting a meta tag on the appointment is the best thing to do here. probably better
// to return information about the outcome and let the handler decide what to do with that information
const tagAppointmentWithEligibilityFailureReason = async ({
  appointment,
  appointmentId,
  oystehr,
  reason,
}: TagAppointmentWithEligibilityFailureReasonParameters): Promise<void> => {
  const system = `${PRIVATE_EXTENSION_BASE_URL}/${ELIGIBILITY_FAILED_REASON_META_TAG}`;
  const index = appointment.meta?.tag?.findIndex((tag) => tag.system === system);

  await oystehr.fhir.patch<Appointment>({
    resourceType: 'Appointment',
    id: appointmentId,
    operations: [
      {
        op: 'add',
        path: `/meta/tag/${index === -1 ? 0 : index}`,
        value: {
          system,
          code: reason,
          display: reason,
        },
      },
    ],
  });
};
