import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter, Patient, Task } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BILLING_INVOICE_STATEMENT_TASK_IDENTIFIER_SYSTEM } from 'utils/lib/fhir/billing-invoice';
import { getTaskResource } from 'utils/lib/fhir/helpers';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { TaskIndicator } from 'utils/lib/types/common';
import {
  INVALID_INPUT_ERROR,
  MISSING_REQUEST_BODY,
  MISSING_REQUEST_SECRETS,
  MISSING_REQUIRED_PARAMETERS,
} from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { BILLING_APP_INVOICE_STATEMENT_INPUT } from '../../../shared/statements/get-statement-details';
import { ZambdaInput } from '../../../shared/types/common';

const ZAMBDA_NAME = 'create-generate-statement-task';

interface CreateGenerateStatementTaskInput {
  encounterId: string;
  billingAppInvoice: boolean;
  invoiceId?: string;
}

let m2mToken: string;

function validateRequestParameters(input: ZambdaInput): CreateGenerateStatementTaskInput {
  if (!input.body) throw MISSING_REQUEST_BODY;
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;

  const body = JSON.parse(input.body) as Record<string, unknown>;
  const encounterId = body.encounterId;
  if (typeof encounterId !== 'string' || encounterId.trim().length === 0) {
    throw MISSING_REQUIRED_PARAMETERS(['encounterId']);
  }

  return {
    encounterId,
    billingAppInvoice: body.billingAppInvoice === true,
    invoiceId: typeof body.invoiceId === 'string' && body.invoiceId ? body.invoiceId : undefined,
  };
}

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedInput = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, input.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, input.secrets);

  const encounter = await oystehr.fhir.get<Encounter>({
    resourceType: 'Encounter',
    id: validatedInput.encounterId,
  });

  const patientReference = encounter.subject?.reference;
  if (!patientReference) {
    throw INVALID_INPUT_ERROR(`Patient reference not found in Encounter/${validatedInput.encounterId}`);
  }

  const patientId = getIdFromReference(patientReference);
  if (!patientId) {
    throw INVALID_INPUT_ERROR(`Patient id not found in Encounter/${validatedInput.encounterId}`);
  }

  const appointmentReference = encounter.appointment?.[0]?.reference;
  const appointmentId = getIdFromReference(appointmentReference);
  if (!appointmentId) {
    throw INVALID_INPUT_ERROR(`Appointment reference not found in Encounter/${validatedInput.encounterId}`);
  }

  const [patient, appointment] = await Promise.all([
    oystehr.fhir.get<Patient>({
      resourceType: 'Patient',
      id: patientId,
    }),
    oystehr.fhir.get<Appointment>({
      resourceType: 'Appointment',
      id: appointmentId,
    }),
  ]);

  const patientName = getFullestAvailableName(patient);
  const appointmentDate = appointment.start
    ? DateTime.fromISO(appointment.start, { setZone: true }).toFormat('yyyy-MM-dd')
    : 'unknown-date';

  const task: Task = {
    ...getTaskResource(
      TaskIndicator.generatePatientStatement,
      `Generate statement for ${patientName} visit on ${appointmentDate}`,
      appointmentId,
      validatedInput.encounterId
    ),
    for: {
      reference: patientReference,
    },
    input: validatedInput.billingAppInvoice ? [BILLING_APP_INVOICE_STATEMENT_INPUT] : undefined,
  };

  // Keyed by the billing invoice, so a retried send creates no second statement.
  const { invoiceId } = validatedInput;
  const createdTask = invoiceId
    ? await oystehr.fhir.create<Task>(
        { ...task, identifier: [{ system: BILLING_INVOICE_STATEMENT_TASK_IDENTIFIER_SYSTEM, value: invoiceId }] },
        {
          ifNoneExist: [
            { name: 'identifier', value: `${BILLING_INVOICE_STATEMENT_TASK_IDENTIFIER_SYSTEM}|${invoiceId}` },
          ],
        }
      )
    : await oystehr.fhir.create<Task>(task);

  return {
    statusCode: 200,
    body: JSON.stringify({
      taskId: createdTask.id,
      taskReference: `Task/${createdTask.id}`,
    }),
  };
});
