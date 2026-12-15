import { APIGatewayProxyResult } from 'aws-lambda';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { createVisitLabelPDF } from '../../shared/pdf/visit-label-pdf';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { getVisitLabelConfig } from '../shared/label-printing';

export const GetVisitLabelBodySchema = z.object({
  encounterId: z.string().uuid(),
});

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

const ZAMBDA_NAME = 'get-or-create-visit-label-pdf';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.log('Validating input');
  const { encounterId, secrets } = validateWithSchema(GetVisitLabelBodySchema, input);

  console.log('Getting token');
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  console.log('token', m2mToken);

  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  // Always regenerate: the label shows patient name/DOB/sex and visit date, any of which can change after the
  // first print. createVisitLabelPDF overwrites the visit's single PDF and reuses its DocumentReference.
  const { labelConfig, patientId } = await getVisitLabelConfig(oystehr, encounterId);

  const { presignedURL, documentReference } = await createVisitLabelPDF(
    labelConfig,
    encounterId,
    patientId,
    secrets,
    m2mToken,
    oystehr
  );

  return {
    body: JSON.stringify([{ documentReference, presignedURL }]),
    statusCode: 200,
  };
});
