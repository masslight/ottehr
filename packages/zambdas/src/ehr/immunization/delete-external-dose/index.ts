import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Immunization, Reference } from 'fhir/r4b';
import {
  DeleteExternalImmunizationRequest,
  DeleteExternalImmunizationResponse,
} from 'utils/lib/types/data/immunization/types';
import { z } from 'zod';
import { checkOrCreateM2MClientToken, getUserToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { resolveCallerPractitionerRef } from '../../../shared/practitioners';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';
import { assertImmunizationStaff, FHIR_ID, removeExternalImmunization } from '../records';

let m2mToken: string;

const ZAMBDA_NAME = 'delete-external-immunization';

const DeleteExternalImmunizationSchema = z.object({
  immunizationId: z.string().regex(FHIR_ID, 'is not a valid id'),
  patientId: z.string().regex(FHIR_ID, 'is not a valid id'),
});

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, ...request } = validateWithSchema(DeleteExternalImmunizationSchema, input);
  await assertImmunizationStaff(input, 'remove immunization records');
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);
  const remover = await resolveCallerPractitionerRef(getUserToken(input), secrets, oystehr);
  const response = await deleteExternalImmunization(oystehr, request, remover);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

/** The record has to be a dose administered externally in the named patient's history; a dose given here is not. */
export async function deleteExternalImmunization(
  oystehr: Oystehr,
  input: DeleteExternalImmunizationRequest,
  remover: Reference
): Promise<DeleteExternalImmunizationResponse> {
  const immunization = await oystehr.fhir.get<Immunization>({ resourceType: 'Immunization', id: input.immunizationId });
  await oystehr.fhir.update<Immunization>(removeExternalImmunization(immunization, input.patientId, remover));
  return { immunizationId: input.immunizationId };
}
