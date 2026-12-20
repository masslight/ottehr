import Oystehr, { SearchParam } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Organization, Task } from 'fhir/r4b';
import { FRIENDLY_PATIENT_ID_SYSTEM_BASE } from 'utils/lib/fhir/constants';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { EncounterBillingSummary } from 'utils/lib/types/api/encounter-billing-summaries.types';
import {
  BILLING_CLAIM_TASK_CODING,
  BILLING_CLAIM_TASK_PAYER_SCAN_LIMIT,
} from 'utils/lib/types/data/billing/billing.constants';
import { SearchBillingClaimTasksInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingClaimTaskItem, SearchBillingClaimTasksResponse } from 'utils/lib/types/data/billing/billing.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { fetchAllPages } from '../../shared/fhir';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { encounterBillingSummariesFromEhr } from '../clinical-encounter-summaries';
import { createBillingClient } from '../shared';
import { getClaimTaskPayerNames } from './payers';

type SearchBillingClaimTasksParams = ValidatedZambdaInput<typeof SearchBillingClaimTasksInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'search-billing-claim-tasks';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(SearchBillingClaimTasksInputSchema, input);
  complexValidation(params);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

function complexValidation(params: SearchBillingClaimTasksParams): void {
  if (params.createdFrom && params.createdTo && params.createdFrom > params.createdTo) {
    throw INVALID_INPUT_ERROR('Creation start date must not be after end date');
  }
}

async function performEffect(
  oystehr: Oystehr,
  params: SearchBillingClaimTasksParams
): Promise<SearchBillingClaimTasksResponse> {
  const { status, createdFrom, createdTo, patientId, patientName, patientIdentifier, offset, pageSize } = params;
  const searchParams = [
    { name: 'code', value: `${BILLING_CLAIM_TASK_CODING.system}|${BILLING_CLAIM_TASK_CODING.code}` },
    { name: '_sort', value: '-authored-on,-_id' },
    { name: '_count', value: String(pageSize) },
    { name: '_offset', value: String(offset) },
    { name: '_total', value: 'accurate' },
  ];
  if (status) searchParams.push({ name: 'status', value: status });
  if (createdFrom) searchParams.push({ name: 'authored-on', value: `ge${createdFrom}` });
  if (createdTo) searchParams.push({ name: 'authored-on', value: `le${createdTo}` });
  if (patientId) searchParams.push({ name: 'subject', value: `Patient/${patientId}` });
  for (const name of patientName?.split(/[\s,]+/).filter(Boolean) ?? []) {
    searchParams.push({ name: 'subject:Patient.name:contains', value: name.replace(/[\\$|]/g, (char) => `\\${char}`) });
  }
  if (patientIdentifier) {
    const projectId = getSecret(SecretsKeys.PROJECT_ID, params.secrets);
    searchParams.push({
      name: 'subject:Patient.identifier',
      value: `${FRIENDLY_PATIENT_ID_SYSTEM_BASE}/${projectId}|${patientIdentifier}`,
    });
  }

  if (params.payerName) {
    return searchByPayer(oystehr, searchParams, params);
  }
  const bundle = await oystehr.fhir.search<Task>({ resourceType: 'Task', params: searchParams });
  const tasks = await getTaskRows(oystehr, bundle.unbundle());
  return { tasks, total: bundle.total ?? 0, offset, pageSize };
}

async function searchByPayer(
  billing: Oystehr,
  searchParams: SearchParam[],
  { payerName, offset, pageSize }: SearchBillingClaimTasksParams
): Promise<SearchBillingClaimTasksResponse> {
  // Include tasks that have no claim yet.
  const filterParams = searchParams.filter(({ name }) => !['_count', '_offset', '_total'].includes(name));
  const matching: BillingClaimTaskItem[] = [];
  const payerCache = new Map<string, Organization>();
  const payer = payerName!.toLowerCase();
  let incomplete = false;
  await fetchAllPages(
    async (scanOffset, count) => {
      const bundle = await billing.fhir.search<Task>({
        resourceType: 'Task',
        params: [
          ...filterParams,
          { name: '_count', value: String(count) },
          { name: '_offset', value: String(scanOffset) },
          { name: '_total', value: 'accurate' },
        ],
      });
      const rows = await getTaskRows(billing, bundle.unbundle(), payerCache);
      matching.push(...rows.filter((row) => row.payerNames.some((name) => name.toLowerCase().includes(payer))));
      incomplete = bundle.link?.some(({ relation }) => relation === 'next') ?? false;
      return bundle;
    },
    100,
    { maxItems: BILLING_CLAIM_TASK_PAYER_SCAN_LIMIT }
  );
  return { tasks: matching.slice(offset, offset + pageSize), total: matching.length, offset, pageSize, incomplete };
}

async function getTaskRows(
  oystehr: Oystehr,
  taskResources: Task[],
  payerCache?: Map<string, Organization>
): Promise<BillingClaimTaskItem[]> {
  const encounterIds = taskResources.flatMap(
    (task) => getIdFromReference(task.encounter?.reference, 'Encounter') || []
  );
  const patientIds = taskResources.flatMap((task) => getIdFromReference(task.for?.reference, 'Patient') || []);
  const { encounters, patientNames } = await encounterBillingSummariesFromEhr(oystehr, encounterIds, patientIds);
  const payerNames = await getClaimTaskPayerNames(oystehr, encounters, payerCache);
  return taskResources.map((task) => toTaskRow(task, encounters, patientNames, payerNames));
}

function toTaskRow(
  task: Task,
  encounters: Record<string, EncounterBillingSummary>,
  patientNames: Record<string, string>,
  payerNames: Map<string, string[]>
): BillingClaimTaskItem {
  const encounterId = getIdFromReference(task.encounter?.reference);
  const patientId = getIdFromReference(task.for?.reference);
  const encounter = encounterId ? encounters[encounterId] : undefined;
  return {
    id: task.id!,
    status: task.status,
    encounterId,
    encounterDate: encounter?.date,
    appointmentId: encounter?.appointmentId,
    patientId,
    patientName: (patientId && patientNames[patientId]) || undefined,
    payerNames: payerNames.get(encounterId ?? '') ?? [],
    createdAt: task.authoredOn,
    updatedAt: task.meta?.lastUpdated,
    error: getFailureMessage(task),
  };
}

function getFailureMessage(task: Task): string | undefined {
  if (task.status !== 'failed') return undefined;
  const reason = task.statusReason?.text;
  if (!reason) return 'Claim creation failed';
  try {
    const error: unknown = JSON.parse(reason);
    if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
      return error.message;
    }
  } catch {
    // The reason can be plain text.
  }
  return reason;
}
