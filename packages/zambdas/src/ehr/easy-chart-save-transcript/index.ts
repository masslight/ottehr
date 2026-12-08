// easy-chart-save-transcript: a transcript typed or edited in the panel, saved to the visit and run
// through createResourcesFromAiInterview exactly as a recording's transcript is.
//
// New (no documentId): a new transcript document, recorded under the caller as its provider.
// Edit (documentId): the document is processed again from the new text, then the Observations extracted
// from the old text are deleted. The delete runs last, so a failure leaves both sets rather than neither.
//
// PHI: never logs the transcript. Envelope only.

import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference, Observation } from 'fhir/r4b';
import { userMe } from 'utils/lib/auth/user-me.helper';
import { SaveTranscriptRequestSchema, SaveTranscriptResponse } from 'utils/lib/easy-chart/api';
import { isTranscriptDocument } from 'utils/lib/easy-chart/narrative';
import { PUBLIC_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { createResourcesFromAiInterview } from '../../shared/ai';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { authorizeEasyChartRequest } from '../easy-chart-shared/authorize';
import { assertVisitIsEditable } from '../easy-chart-shared/visit-lock';

const ZAMBDA_NAME = 'easy-chart-save-transcript';

let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, transcript, encounterId, documentId } = validateWithSchema(SaveTranscriptRequestSchema, input);

  const { userToken, isServiceClient } = await authorizeEasyChartRequest(input, encounterId, secrets, ZAMBDA_NAME);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  // Every write below runs under the M2M token, so a signed visit has to be refused here, not just in the EHR.
  const [editableResult, documentResult, staleObsResult, callerProfileResult] = await Promise.allSettled([
    assertVisitIsEditable(oystehr, encounterId, ZAMBDA_NAME),
    documentId ? oystehr.fhir.get<DocumentReference>({ resourceType: 'DocumentReference', id: documentId }) : undefined,
    documentId
      ? oystehr.fhir
          .search<Observation>({
            resourceType: 'Observation',
            params: [{ name: 'derived-from', value: `DocumentReference/${documentId}` }],
          })
          .then((bundle) => bundle.unbundle().flatMap((obs) => (obs.id ? [obs.id] : [])))
      : [],
    !documentId && !isServiceClient ? userMe(userToken, secrets).then((user) => user.profile) : null,
  ]);
  settledValueOrThrow(editableResult);
  const fetchedDocument = settledValueOrThrow(documentResult);

  let existing: DocumentReference | undefined;
  let staleObservationIds: string[] = [];
  let providerUserProfile: string | null;
  if (documentId && fetchedDocument) {
    existing = fetchedDocument;
    if (!existing.context?.encounter?.some((ref) => ref.reference === `Encounter/${encounterId}`)) {
      throw INVALID_INPUT_ERROR('The transcript does not belong to this visit');
    }
    if (!isTranscriptDocument(existing)) {
      throw INVALID_INPUT_ERROR('The document is not a transcript');
    }
    // The document keeps the provider it was recorded under; a chat transcript has none.
    providerUserProfile =
      existing.extension?.find((e) => e.url === `${PUBLIC_EXTENSION_BASE_URL}/provider`)?.valueReference?.reference ??
      null;
    staleObservationIds = settledValueOrThrow(staleObsResult);
  } else {
    // A service client has no user profile, so its transcript is stored as a chat transcript.
    providerUserProfile = settledValueOrThrow(callerProfileResult);
  }

  const created = await createResourcesFromAiInterview(
    oystehr,
    encounterId,
    transcript,
    null,
    undefined,
    null,
    providerUserProfile,
    existing,
    secrets,
    'easy-chart-save-transcript'
  );

  if (staleObservationIds.length > 0) {
    await oystehr.fhir.batch({
      requests: staleObservationIds.map((id) => ({ method: 'DELETE' as const, url: `/Observation/${id}` })),
    });
  }

  // `created` is "Type/id,Type/id,…"; the client needs the transcript document.
  const savedDocumentId =
    documentId ??
    getIdFromReference(
      created.split(',').find((ref) => ref.startsWith('DocumentReference/')),
      'DocumentReference'
    );
  if (!savedDocumentId) {
    throw new Error(`[${ZAMBDA_NAME}] the pipeline wrote no DocumentReference`);
  }
  console.log(
    `[${ZAMBDA_NAME}] ${documentId ? 'reprocessed' : 'created'} DocumentReference/${savedDocumentId} ` +
      `(${transcript.length} chars; ${staleObservationIds.length} stale observations removed)`
  );

  const response: SaveTranscriptResponse = { documentId: savedDocumentId };
  return { statusCode: 200, body: JSON.stringify(response) };
});
