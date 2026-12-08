import Oystehr, { BatchInputDeleteRequest, BatchInputPutRequest, BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference, List } from 'fhir/r4b';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import {
  DeleteApprovedPatientEducationInput,
  DeleteApprovedPatientEducationOutput,
} from 'utils/lib/types/api/approved-patient-education.types';
import {
  PATIENT_EDUCATION_APPROVED_DOC_TYPE_CODE,
  PATIENT_EDUCATION_APPROVED_LIST_IDENTIFIER,
} from 'utils/lib/types/data/paperwork/paperwork.constants';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { topLevelCatch } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { deleteZ3Object } from '../../shared/z3Utils';

const deleteApprovedPatientEducationInputSchema: z.ZodType<DeleteApprovedPatientEducationInput> = z.object({
  documentReferenceId: z.string().min(1, 'documentReferenceId is required'),
});

let m2mToken: string;

export const index = wrapHandler(
  'delete-approved-patient-education',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    try {
      const validatedInput = validateWithSchema(deleteApprovedPatientEducationInputSchema, input);
      m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedInput.secrets);
      const oystehr = createClinicalOystehrClient(m2mToken, validatedInput.secrets);

      const result = await performEffect(validatedInput, oystehr, m2mToken);
      return {
        statusCode: 200,
        body: JSON.stringify(result),
      };
    } catch (error: unknown) {
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, input.secrets);
      return topLevelCatch('delete-approved-patient-education', error, ENVIRONMENT);
    }
  }
);

const performEffect = async (
  validatedInput: DeleteApprovedPatientEducationInput & Pick<ZambdaInput, 'secrets'>,
  oystehr: Oystehr,
  token: string
): Promise<DeleteApprovedPatientEducationOutput> => {
  const { documentReferenceId } = validatedInput;

  const [docRefResult, listSearchResult] = await Promise.allSettled([
    oystehr.fhir.get<DocumentReference>({
      resourceType: 'DocumentReference',
      id: documentReferenceId,
    }),
    oystehr.fhir.search<List>({
      resourceType: 'List',
      params: [
        {
          name: 'identifier',
          value: `${PATIENT_EDUCATION_APPROVED_LIST_IDENTIFIER.system}|${PATIENT_EDUCATION_APPROVED_LIST_IDENTIFIER.value}`,
        },
      ],
    }),
  ]);
  const docRef = settledValueOrThrow(docRefResult);
  const isApprovedPatientEducation = (docRef.type?.coding ?? []).some(
    (c) => c.code === PATIENT_EDUCATION_APPROVED_DOC_TYPE_CODE
  );
  if (!isApprovedPatientEducation) {
    throw new Error('DocumentReference is not an approved patient education entry');
  }
  const z3Url = docRef.content?.[0]?.attachment?.url;

  const list = settledValueOrThrow(listSearchResult).unbundle()[0];

  const requests: BatchInputRequest<List | DocumentReference>[] = [];
  const deleteDocRef: BatchInputDeleteRequest = {
    method: 'DELETE',
    url: `/DocumentReference/${documentReferenceId}`,
  };
  requests.push(deleteDocRef);

  if (list) {
    const remainingEntries = (list.entry ?? []).filter((entry) => {
      const ref = entry.item.reference ?? '';
      return ref.split('/').pop() !== documentReferenceId;
    });
    const updatedList: List = { ...list, entry: remainingEntries };
    const updateList: BatchInputPutRequest<List> = {
      method: 'PUT',
      url: `/List/${list.id}`,
      resource: updatedList,
    };
    requests.push(updateList);
  }

  await oystehr.fhir.transaction<DocumentReference | List>({ requests });

  if (z3Url) {
    try {
      await deleteZ3Object(z3Url, token);
    } catch (cleanupErr) {
      console.warn('Failed to delete Z3 object for approved patient education', z3Url, cleanupErr);
    }
  }

  return { success: true };
};
