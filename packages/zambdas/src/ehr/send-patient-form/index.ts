import { APIGatewayProxyResult } from 'aws-lambda';
import { Encounter, Patient, Practitioner, Questionnaire, QuestionnaireResponse } from 'fhir/r4b';
import { QR_DISTRIBUTION_TAG, QR_SENT_BY_SYSTEM } from 'utils/lib/fhir/constants';
import { isAnnotationFollowupEncounter } from 'utils/lib/fhir/encounter';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { qrSentManually } from 'utils/lib/helpers/practice-managed-questionnaires';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { SendPatientFormOutput } from 'utils/lib/types/data/send-patient-form';
import { FHIR_RESOURCE_NOT_FOUND_CUSTOM } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { sendSmsForPatient } from '../../shared/communication';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { getMyPractitionerId } from '../../shared/practitioners';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'send-patient-form';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { appointmentId, questionnaireId, notifyPatient, encounterId, secrets, userToken } =
    validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const [questionnaireResult, userPractitionerResult, encounterBundleResult] = await Promise.allSettled([
    oystehr.fhir.get<Questionnaire>({ resourceType: 'Questionnaire', id: questionnaireId }),
    (async () => {
      const userPractitionerId = await getMyPractitionerId(userToken, secrets);
      const userPractitioner = await oystehr.fhir.get<Practitioner>({
        resourceType: 'Practitioner',
        id: userPractitionerId,
      });
      return { userPractitionerId, userPractitioner };
    })(),
    oystehr.fhir.search<Encounter | Patient | QuestionnaireResponse>({
      resourceType: 'Encounter',
      params: [
        { name: 'appointment', value: `Appointment/${appointmentId}` },
        { name: '_include', value: 'Encounter:subject' },
        { name: '_revinclude', value: 'QuestionnaireResponse:encounter' },
      ],
    }),
  ]);
  const { userPractitionerId, userPractitioner } = settledValueOrThrow(userPractitionerResult);
  const questionnaire = settledValueOrThrow(questionnaireResult);

  if (!questionnaire) throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`Could not find the Questionnaire/${questionnaireId}`);

  const canonicalUrl = `${questionnaire.url}|${questionnaire.version}`;

  const questionnaireName = questionnaire.title || 'a form';

  const resources = settledValueOrThrow(encounterBundleResult).unbundle();

  const patient = resources.find((r) => r.resourceType === 'Patient');
  // The encounter on screen when given; otherwise the visit's own encounter, never an attached follow-up note.
  const encounter = resources.find(
    (r): r is Encounter =>
      r.resourceType === 'Encounter' && (encounterId ? r.id === encounterId : !isAnnotationFollowupEncounter(r))
  );
  const questionnaireResponses = resources
    .filter((r) => r.resourceType === 'QuestionnaireResponse')
    .filter(
      (r) =>
        qrSentManually(r) &&
        r.questionnaire === canonicalUrl &&
        r.status === 'in-progress' &&
        r.encounter?.reference === `Encounter/${encounter?.id}`
    );

  if (!patient) {
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`Could not find the patient resource for Appointment/${appointmentId}`);
  }
  if (!encounter) {
    throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`Could not find the encounter resource for Appointment/${appointmentId}`);
  }

  let questionnaireResponseId = questionnaireResponses?.[0]?.id;

  if (!questionnaireResponseId) {
    console.log('no existing form found, creating a new one');

    const tags = [
      QR_DISTRIBUTION_TAG,
      {
        system: QR_SENT_BY_SYSTEM,
        code: `Practitioner/${userPractitionerId}`,
        display: getFullestAvailableName(userPractitioner),
      },
    ];

    // create the QR
    const newQr: QuestionnaireResponse = {
      resourceType: 'QuestionnaireResponse',
      meta: { tag: tags },
      questionnaire: `${questionnaire.url}|${questionnaire.version}`,
      status: 'in-progress',
      subject: { reference: `Patient/${patient.id}` },
      encounter: { reference: `Encounter/${encounter.id}` },
      item: questionnaire.item?.map((item) => {
        return {
          linkId: item.linkId,
          item: [],
        };
      }),
    };

    const created = await oystehr.fhir.create<QuestionnaireResponse>(newQr);
    questionnaireResponseId = created.id;
  }

  if (notifyPatient === false) {
    return { statusCode: 200, body: JSON.stringify({ questionnaireResponseId } satisfies SendPatientFormOutput) };
  }

  // Build the form URL. Patient-level links omit the appointment segment.
  const websiteUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  const formUrl = `${websiteUrl}/forms/${questionnaireResponseId}`;

  // Send SMS to the patient
  const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, secrets);
  const message = `Please complete ${questionnaireName} for your visit: ${formUrl}`;
  await sendSmsForPatient(message, oystehr, patient, ENVIRONMENT);

  console.log(`Form link sent to Patient/${patient.id}: ${formUrl}`);

  const response: SendPatientFormOutput = {
    questionnaireResponseId,
  };

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});
