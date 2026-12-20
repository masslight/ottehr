import { APIGatewayProxyResult } from 'aws-lambda';
import { Task } from 'fhir/r4b';
import { ADHOC_REPORT_TASK_CODE } from 'utils/lib/types/adhoc/generation/report-task';
import { SAVED_AD_HOC_REPORT_ROLES } from 'utils/lib/types/api/adhoc-report-access';
import { adHocReportTaskStatus, createAdHocReportTask } from '../../shared/adhoc-report';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { requireAdHocDatasetAccess } from '../../shared/saved-adhoc-report';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;

const ZAMBDA_NAME = 'adhoc-report';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  const { secrets } = params;

  const user = await requireUserWithRole(getUserToken(input), secrets, SAVED_AD_HOC_REPORT_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  if ('taskId' in params) {
    const task = await oystehr.fhir.get<Task>({ resourceType: 'Task', id: params.taskId });
    const body = await adHocReportTaskStatus(task, ADHOC_REPORT_TASK_CODE, m2mToken, user);
    return { statusCode: 200, body: JSON.stringify(body) };
  }

  await requireAdHocDatasetAccess(oystehr, user, params);

  const task = await createAdHocReportTask(oystehr, ADHOC_REPORT_TASK_CODE, params, user);

  return { statusCode: 200, body: JSON.stringify({ taskId: task.id }) };
});
