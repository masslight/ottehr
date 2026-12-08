import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { CODE_SYSTEM_ICD_10 } from 'utils/lib/helpers/rcm/constants';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import {
  UpdateApprovedPatientEducationCodesInput,
  UpdateApprovedPatientEducationCodesOutput,
} from 'utils/lib/types/api/approved-patient-education.types';
import {
  PATIENT_EDUCATION_APPROVED_DOC_TYPE_CODE,
  PATIENT_EDUCATION_APPROVED_ICD_EXTENSION_URL,
} from 'utils/lib/types/data/paperwork/paperwork.constants';
import { ALREADY_EXISTS_WITH_MESSAGE } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { topLevelCatch } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { findConflictingApprovedEducationIcdCodes } from '../shared/approved-patient-education-helpers';

const icdCodeSchema = z.object({
  code: z.string().min(1, 'Each icdCode must have a code'),
  display: z.string(),
});

const updateApprovedPatientEducationCodesInputSchema: z.ZodType<UpdateApprovedPatientEducationCodesInput> = z.object({
  documentReferenceId: z.string().min(1, 'documentReferenceId is required'),
  icdCodes: z.array(icdCodeSchema).min(1, 'icdCodes must be a non-empty array'),
});

let m2mToken: string;

type ValidatedInput = UpdateApprovedPatientEducationCodesInput & Pick<ZambdaInput, 'secrets'>;

interface EffectInput extends ValidatedInput {
  target: DocumentReference;
}

export const index = wrapHandler(
  'update-approved-patient-education-codes',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    try {
      const validatedInput = validateWithSchema(updateApprovedPatientEducationCodesInputSchema, input);
      m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedInput.secrets);
      const oystehr = createClinicalOystehrClient(m2mToken, validatedInput.secrets);

      const effectInput = await complexValidation(validatedInput, oystehr);
      const result = await performEffect(effectInput, oystehr);
      return {
        statusCode: 200,
        body: JSON.stringify(result),
      };
    } catch (error: unknown) {
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, input.secrets);
      return topLevelCatch('update-approved-patient-education-codes', error, ENVIRONMENT);
    }
  }
);

const complexValidation = async (validatedInput: ValidatedInput, oystehr: Oystehr): Promise<EffectInput> => {
  const { documentReferenceId, icdCodes } = validatedInput;

  const [targetResult, othersResult] = await Promise.allSettled([
    oystehr.fhir.get<DocumentReference>({
      resourceType: 'DocumentReference',
      id: documentReferenceId,
    }),
    getAllFhirSearchPages<DocumentReference>(
      {
        resourceType: 'DocumentReference',
        params: [{ name: 'type', value: PATIENT_EDUCATION_APPROVED_DOC_TYPE_CODE }],
      },
      oystehr
    ),
  ]);
  const target = settledValueOrThrow(targetResult);

  const isApproved = (target.type?.coding ?? []).some((c) => c.code === PATIENT_EDUCATION_APPROVED_DOC_TYPE_CODE);
  if (!isApproved) {
    throw new Error('DocumentReference is not an approved patient education entry');
  }

  // Reject duplicates against other approved-education DocumentReferences of the same language —
  // English and Spanish PDFs for the same ICD code are allowed to coexist.
  const conflictingCodes = findConflictingApprovedEducationIcdCodes(
    target,
    settledValueOrThrow(othersResult),
    icdCodes
  );
  if (conflictingCodes.length > 0) {
    throw ALREADY_EXISTS_WITH_MESSAGE(
      `The following ICD codes are already used by other approved PDFs: ${conflictingCodes.join(', ')}`
    );
  }

  return { ...validatedInput, target };
};

const performEffect = async (
  effectInput: EffectInput,
  oystehr: Oystehr
): Promise<UpdateApprovedPatientEducationCodesOutput> => {
  const { documentReferenceId, icdCodes, target } = effectInput;

  const updatedDocRef: DocumentReference = {
    ...target,
    extension: [
      ...(target.extension ?? []).filter((e) => e.url !== PATIENT_EDUCATION_APPROVED_ICD_EXTENSION_URL),
      {
        url: PATIENT_EDUCATION_APPROVED_ICD_EXTENSION_URL,
        extension: icdCodes.map((c) => ({
          url: 'icdCode',
          valueCoding: {
            system: CODE_SYSTEM_ICD_10,
            code: c.code,
            display: c.display,
          },
        })),
      },
    ],
  };

  await oystehr.fhir.update<DocumentReference>(updatedDocRef);

  return { documentReferenceId };
};
