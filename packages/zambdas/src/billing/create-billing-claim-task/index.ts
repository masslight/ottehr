import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Task } from 'fhir/r4b';
import { BILLING_CLAIM_TASK_CODING } from 'utils/lib/types/data/billing/billing.constants';
import { CreateBillingClaimTaskInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { findBillingClaimForEncounter } from '../payments';
import { createBillingClient } from '../shared';

type CreateBillingClaimTaskParams = ValidatedZambdaInput<typeof CreateBillingClaimTaskInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'create-billing-claim-task';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(CreateBillingClaimTaskInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const billingOystehr = createBillingClient(m2mToken, params.secrets);

  // The encounter is not checked here: a task for a missing encounter fails in the Claim Creation Queue.
  const response = await performEffect(billingOystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

async function performEffect(
  oystehr: Oystehr,
  params: CreateBillingClaimTaskParams
): Promise<{ taskId: string } | { claimId: string }> {
  const existingClaim = await findBillingClaimForEncounter(oystehr, params.encounterId);
  if (existingClaim?.id) return { claimId: existingClaim.id };

  // Re-signing reuses the task. Failed tasks are retried from the billing queue.
  const taskParams = [
    { name: 'code', value: `${BILLING_CLAIM_TASK_CODING.system}|${BILLING_CLAIM_TASK_CODING.code}` },
    { name: 'encounter', value: `Encounter/${params.encounterId}` },
    { name: 'status', value: 'draft,requested,received,accepted,ready,in-progress,on-hold,completed,failed' },
  ];
  const existingTask = (
    await oystehr.fhir.search<Task>({ resourceType: 'Task', params: [...taskParams, { name: '_count', value: '1' }] })
  ).unbundle()[0];
  if (existingTask?.id) return { taskId: existingTask.id };

  const task = await oystehr.fhir.create<Task>(
    {
      resourceType: 'Task',
      status: 'requested',
      intent: 'order',
      code: { coding: [BILLING_CLAIM_TASK_CODING] },
      description: 'Create billing claim',
      authoredOn: new Date().toISOString(),
      for: { reference: `Patient/${params.patientId}` },
      encounter: { reference: `Encounter/${params.encounterId}` },
    },
    { ifNoneExist: taskParams }
  );
  return { taskId: task.id };
}
