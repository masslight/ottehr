import { AnthropicInput, AnthropicMessagesModelId, ChatAnthropic } from '@langchain/anthropic';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessageChunk, BaseMessageLike, MessageContentComplex } from '@langchain/core/messages';
import Oystehr, { BatchInputPostRequest, BatchInputPutRequest, BatchInputRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Appointment, Condition, DocumentReference, Encounter, Observation, Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { uuid } from 'short-uuid';
import { NarrativeLine } from 'utils/lib/easy-chart/api';
import {
  EASY_CHART_NARRATIVE_EXTENSION_URL,
  narrativeExtension,
  TRANSCRIPT_ATTACHMENT_TITLE,
} from 'utils/lib/easy-chart/narrative';
import {
  DOCUMENT_REFERENCE_SUMMARY_FROM_AUDIO,
  DOCUMENT_REFERENCE_SUMMARY_FROM_CHAT,
  PUBLIC_EXTENSION_BASE_URL,
  SERVICE_CATEGORY_SYSTEM,
} from 'utils/lib/fhir/constants';
import { makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getFormatDuration } from 'utils/lib/helpers/helpers';
import { FEATURE_FLAGS_CONFIG } from 'utils/lib/ottehr-config/feature-flags';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { LlmEffort, LlmThinkingMode, VERTEX_AI_MODEL } from 'utils/lib/types/api/ai-models.constants';
import { VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE } from 'utils/lib/types/api/appointment.types';
import { AiObservationField } from 'utils/lib/types/api/chart-data/chart-data.constants';
import { AI_OBSERVATION_META_SYSTEM } from 'utils/lib/types/api/chart-data/chart-data.types';
import { AiSuggestionItem } from 'utils/lib/types/data/screening-questions/types';
import { MIME_TYPES } from 'utils/lib/utils/file';
import { fixAndParseJsonObjectFromString } from 'utils/lib/validation/json-fix';
import { generateNarrative } from '../ehr/easy-chart-shared/narrative';
import { makeObservationResource } from './chart-data/index';
import { assertDefined } from './helpers';
import { parseCreatedResourcesBundle, saveResourceRequest, updateResourceRequest } from './resources.helpers';
import { removeTranscriptLoop, withoutLeadingTime } from './transcript-guard';
import { createPresignedUrl } from './z3Utils';

export const NO_SPEECH_DETECTED = 'NO_SPEECH_DETECTED';

export const TRANSCRIPT_PROMPT =
  'Give a transcript of this file, include only the transcript without other input, include who the speaker is ' +
  'with labels for the provider and the patient. If the audio contains just silence or background noise, ' +
  `respond with "${NO_SPEECH_DETECTED}". ` +
  // A time on every line keeps the model anchored to the audio; without it, it can get stuck repeating a phrase.
  'Start each line with the time it is spoken (m:ss), then the speaker label.';

const TRANSCRIPTION_ATTEMPT_TIMEOUT_MS = 240_000;
const EXTRACTION_ATTEMPT_TIMEOUT_MS = 60_000;

let chatbot: ChatAnthropic;

export function getPrompt(patientInfoDetails: string, fields: string): string {
  return `I'll give you a transcript of a chat between a healthcare provider and a patient.
Patient details: ${patientInfoDetails}
Please generate ${fields} based on the transcript.
Return JSON. No markdown. Use camelCase keys.

FORMAT RULES:
- "historyOfPresentIllness", "mechanismOfInjury", "socialHistory", and "familyHistory" should be a single descriptive prose string.
- For the following sections, provide BOTH a prose summary string AND a companion array of individual items with the suffix "Items":
  pastMedicalHistory / pastMedicalHistoryItems,
  pastSurgicalHistory / pastSurgicalHistoryItems,
  medicationsHistory / medicationsHistoryItems,
  allergies / allergiesItems,
  hospitalizationsHistory / hospitalizationsHistoryItems,
  labs / labsItems,
  erx / erxItems,
  procedures / proceduresItems.
- The prose string summarizes the information as a readable sentence.
- Each item in the Items array must be an object with "display" and "searchTerms":
  - "display": the term or phrase as it appears verbatim in the prose (used for highlighting).
  - "searchTerms": an array of 1 to 3 terms to search a medical database.
    For medications and allergies: always include the display term as the first entry (it may be a valid brand name). Add clinical synonyms when the display is colloquial (e.g. "Tylenol" -> ["Tylenol", "acetaminophen"]).
    For conditions, surgical history, and hospitalizations: use ONLY clinical/standard terms suitable for ICD-10 or CPT search. Do NOT include the lay display term if it differs from the clinical term (e.g. "ear infections" -> ["otitis media"], NOT ["ear infections", "otitis media"]).
- For medications: display is the medication name from the prose. searchTerms are standard drug names.
- For allergies: display is the allergen name from the prose. searchTerms are standard allergen names. Do NOT include reactions.
- For conditions: display is the condition as stated in the prose. searchTerms are ICD-10 compatible clinical terms.
- For surgical history: display is the procedure as stated. searchTerms are standard procedure names.
- For hospitalizations: display is the reason as stated. searchTerms are standard clinical terms.
- Do NOT include items the patient denies or negates.
- Omit sections with no relevant information entirely.

Example response:
{
  "historyOfPresentIllness": "The patient presents with chest pain for 2 days, worsening with exertion.",
  "pastMedicalHistory": "History of high blood pressure and sugar disease.",
  "pastMedicalHistoryItems": [{"display": "high blood pressure", "searchTerms": ["hypertension"]}, {"display": "sugar disease", "searchTerms": ["diabetes mellitus"]}],
  "pastSurgicalHistory": "Appendectomy in 2019.",
  "pastSurgicalHistoryItems": [{"display": "appendectomy", "searchTerms": ["appendectomy"]}],
  "medicationsHistory": "Currently taking a blood thinner and Metformin twice daily.",
  "medicationsHistoryItems": [{"display": "blood thinner", "searchTerms": ["warfarin", "apixaban", "enoxaparin"]}, {"display": "Metformin", "searchTerms": ["Metformin"]}],
  "allergies": "Allergic to penicillin, tree nuts, and sulfa drugs.",
  "allergiesItems": [{"display": "penicillin", "searchTerms": ["penicillin"]}, {"display": "tree nuts", "searchTerms": ["tree nut"]}, {"display": "sulfa drugs", "searchTerms": ["sulfonamide"]}],
  "socialHistory": "Non-smoker, occasional alcohol use.",
  "familyHistory": "Father with coronary artery disease, mother with breast cancer.",
  "hospitalizationsHistory": "Hospitalized for pneumonia in January 2023.",
  "hospitalizationsHistoryItems": [{"display": "pneumonia", "searchTerms": ["pneumonia"]}],
  "labs": "CBC and BMP ordered.",
  "labsItems": [{"display": "CBC", "searchTerms": ["CBC"]}, {"display": "BMP", "searchTerms": ["BMP"]}],
  "erx": "Amoxicillin 500mg prescribed.",
  "erxItems": [{"display": "Amoxicillin", "searchTerms": ["Amoxicillin"]}],
  "procedures": "Wound closure performed.",
  "proceduresItems": [{"display": "wound closure", "searchTerms": ["wound closure"]}]
}
The transcript: `;
}

const AI_RESPONSE_KEY_TO_FIELD = {
  historyOfPresentIllness: AiObservationField.HistoryOfPresentIllness,
  mechanismOfInjury: AiObservationField.MechanismOfInjury,
  pastMedicalHistory: AiObservationField.PastMedicalHistory,
  pastSurgicalHistory: AiObservationField.PastSurgicalHistory,
  medicationsHistory: AiObservationField.MedicationsHistory,
  allergies: AiObservationField.Allergies,
  socialHistory: AiObservationField.SocialHistory,
  familyHistory: AiObservationField.FamilyHistory,
  hospitalizationsHistory: AiObservationField.HospitalizationsHistory,
  labs: AiObservationField.Labs,
  erx: AiObservationField.eRX,
  procedures: AiObservationField.Procedures,
};

const TERMINAL_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

interface VertexAIRequestOptions {
  /** Sequential retries wait for an error; hedged requests overlap to reduce latency. */
  retryMode?: 'sequential' | 'hedged';
  attemptTimeoutMs?: number;
}

export async function invokeChatbotVertexAI(
  input: MessageContentComplex[],
  secrets: Secrets | null,
  feature: string,
  responseSchema?: object,
  model: string = VERTEX_AI_MODEL.id,
  options: VertexAIRequestOptions = {}
): Promise<string> {
  const GOOGLE_CLOUD_PROJECT_ID = getSecret(SecretsKeys.GOOGLE_CLOUD_PROJECT_ID, secrets);
  const GOOGLE_CLOUD_API_KEY = getSecret(SecretsKeys.GOOGLE_CLOUD_API_KEY, secrets);
  const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, secrets);
  const PROJECT_ID = getSecret(SecretsKeys.PROJECT_ID, secrets);
  const RETRY_COUNT = 3;
  const FIRST_DELAY_MS = 3000;
  const JITTER = 0.01;

  const shouldRetry = (status: number): boolean => {
    // Retry on rate limiting and server errors
    // these http status codes were chosen by an AI and while they look reasonable they are suspect
    return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
  };

  const backoffTimes = Array.from({ length: RETRY_COUNT }, (_, i) =>
    // This ends up with an array of exponential backoff times with small perturbations like [ 0, 3002, 5964, 12077, 24109 ]
    // for more information about this approach see https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
    i === 0 ? 0 : 2 ** (i - 1) * FIRST_DELAY_MS * (1 - JITTER + Math.random() * JITTER * 2)
  );

  let resolved = false;
  let terminal = false; // a non-retryable status came back; further attempts would just resend the payload
  let failTerminally: (error: Error) => void = () => undefined;
  const terminalFailure = new Promise<never>((_resolve, reject) => {
    failTerminally = reject;
  });
  const request = async (backoffTime: number): Promise<string> => {
    await new Promise((resolve) => setTimeout(resolve, backoffTime));

    // Reject rather than resolve, so a skipped attempt can never become Promise.any's winning value.
    if (resolved || terminal) throw new Error('Vertex AI attempt superseded');

    const startedAt = Date.now();
    const { attemptTimeoutMs } = options;
    const abort = new AbortController();
    const attemptTimer = attemptTimeoutMs
      ? setTimeout(
          () => abort.abort(new Error(`Vertex AI attempt timed out after ${attemptTimeoutMs} ms`)),
          attemptTimeoutMs
        )
      : undefined;
    try {
      const response = await fetch(
        `https://aiplatform.googleapis.com/v1/projects/${GOOGLE_CLOUD_PROJECT_ID}/locations/global/publishers/google/models/${model}:generateContent?key=${GOOGLE_CLOUD_API_KEY}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vertex-AI-LLM-Request-Type': 'shared',
            'X-Vertex-AI-LLM-Shared-Request-Type': 'priority',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [input] }],
            labels: {
              ottehr_feature: feature,
              ottehr_environment: ENVIRONMENT,
              ottehr_project_id: PROJECT_ID,
            },
            generationConfig: {
              temperature: 0,
              ...(responseSchema && {
                responseMimeType: 'application/json',
                responseSchema,
              }),
            },
          }),
          signal: abort.signal,
        }
      );

      if (!response.ok) {
        const errorBody = await response.text();
        if (shouldRetry(response.status)) {
          // Carry Vertex's own message: if every attempt fails this is all the caller gets to go on.
          throw new Error(`Retryable error: ${response.status} ${errorBody.slice(0, 500)}`);
        }
        terminal = true;
        const failure = new Error(
          `Vertex AI request failed: ${response.status} ${response.statusText} ${errorBody.slice(0, 1000)}`
        );
        failTerminally(failure);
        throw failure;
      }

      const body = await response.text();
      // Size only: on a transcription call the body is the transcript, which is PHI.
      console.log(`Vertex AI responded with ${body.length} bytes in ${Date.now() - startedAt} ms`);

      let parsed: any;
      try {
        parsed = JSON.parse(body);
      } catch {
        // A proxy's HTML error page or a truncated response would otherwise throw a bare SyntaxError.
        throw new Error(`Vertex AI returned a non-JSON body: ${body.slice(0, 1000)}`);
      }

      const finishReason = parsed?.candidates?.[0]?.finishReason;
      if (finishReason !== 'STOP') {
        console.warn(`Vertex AI output finishReason: ${finishReason}`);
      }

      const candidate = parsed?.candidates?.[0];
      const text = candidate?.content?.parts?.[0]?.text;
      if (typeof text !== 'string' || text.trim().length === 0) {
        const { candidates: _candidates, ...metadata } = parsed ?? {};
        const reason = JSON.stringify({ finishReason: candidate?.finishReason, ...metadata }).slice(0, 1000);
        const failure = new Error(`Vertex AI returned no text: ${reason}`);
        if (TERMINAL_FINISH_REASONS.has(candidate?.finishReason) || parsed?.promptFeedback?.blockReason) {
          terminal = true;
          failTerminally(failure);
        }
        throw failure;
      }

      resolved = true;
      return text;
    } catch (error) {
      // One attempt failing is not an incident — the ladder exists because Vertex sheds load with 429s and a
      // later attempt usually succeeds. Keep it in the log for the trace, but don't report it: reporting here
      // raised a Sentry alert for every self-healed retry, and double-reported the ones that did fail, since
      // whatever this function finally throws reaches Sentry once via the handler's topLevelCatch.
      console.warn('Vertex AI attempt failed:', error);
      throw error;
    } finally {
      clearTimeout(attemptTimer);
    }
  };

  const requestSequentially = async (): Promise<string> => {
    const errors: unknown[] = [];
    for (const backoffTime of backoffTimes) {
      try {
        return await request(backoffTime);
      } catch (error) {
        errors.push(error);
      }
    }
    throw new AggregateError(errors, 'All Vertex AI attempts failed');
  };

  try {
    const attempts =
      options.retryMode === 'sequential' ? requestSequentially() : Promise.any(backoffTimes.map(request));
    return await Promise.race([attempts, terminalFailure]);
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error;
    // AggregateError's own message is just "All promises were rejected", so unpack the reasons — otherwise
    // the most common failure mode stays as opaque as the TypeError this used to throw.
    const reasons = error.errors.map((reason) => (reason instanceof Error ? reason.message : String(reason)));
    throw new Error(`Vertex AI request failed after ${backoffTimes.length} attempts: ${reasons.join('; ')}`);
  }
}

/**
 * Downloads an audio recording from Z3, transcribes it with Vertex AI, and creates the Ambient Scribe
 * resources (DocumentReference + AI Observations) from the transcript. Shared by the in-person
 * create-resources-from-audio-recording zambda and the telemed process-telemed-recording subscription so
 * both feed the recording through an identical pipeline.
 */
export async function transcribeAndCreateResourcesFromZ3Audio(
  oystehr: Oystehr,
  m2mToken: string,
  args: {
    encounterID: string;
    z3URL: string;
    duration?: number;
    providerUserProfile: string | null;
    existingDocumentReference?: DocumentReference;
  },
  secrets: Secrets | null
): Promise<string> {
  const presignedFileDownloadUrl = await createPresignedUrl(m2mToken, args.z3URL, 'download');
  const file = await fetch(presignedFileDownloadUrl);
  if (!file.ok) {
    throw new Error(
      `[transcribeAndCreateResourcesFromZ3Audio] Failed to download audio from Z3: ${file.status} ${file.statusText}`
    );
  }
  const bytes = await file.arrayBuffer();
  const fileBase64 = Buffer.from(bytes).toString('base64');
  const rawMimeType = file.headers.get('Content-Type') || 'unknown';

  // Vertex requires a concrete audio/* MIME type on the inlineData and rejects anything else with a bare
  // INVALID_ARGUMENT. The in-person upload tags the object with the browser's actual recorded type
  // (audio/webm on desktop, audio/mp4 on iOS Safari), but the Oystehr-managed telemed recording's Z3 object
  // can come back with a generic application/octet-stream (or no) Content-Type. Telemed recordings are
  // always MP4, so fall back to audio/mp4 when Z3 doesn't give us a real audio/* type.
  const mimeType = rawMimeType.startsWith('audio/') ? rawMimeType : 'audio/mp4';
  console.log(
    `[transcribeAndCreateResourcesFromZ3Audio] z3URL=${args.z3URL} rawContentType=${rawMimeType} sentMimeType=${mimeType} bytes=${bytes.byteLength} base64Length=${fileBase64.length}`
  );

  // Sequential: a transcription takes longer than the hedged ladder's 3 s step, so hedging would send the
  // recording two or three times and throw the extra answers away.
  const rawTranscript = await invokeChatbotVertexAI(
    [{ text: TRANSCRIPT_PROMPT }, { inlineData: { mimeType, data: fileBase64 } }],
    secrets,
    'ambient-scribe-transcription',
    undefined,
    undefined,
    { retryMode: 'sequential', attemptTimeoutMs: TRANSCRIPTION_ATTEMPT_TIMEOUT_MS }
  );
  const { transcript, looped } = removeTranscriptLoop(rawTranscript);
  if (looped) {
    // Error level so it reaches monitoring; the transcript is PHI, so log sizes only.
    console.error(
      `[transcribeAndCreateResourcesFromZ3Audio] transcription repeated itself; cut from ${rawTranscript.length} to ${transcript.length} chars z3URL=${args.z3URL}`
    );
  }

  // Trim: Vertex commonly wraps the sentinel in trailing whitespace/newline, and an untrimmed compare would
  // fall through and build chart resources out of the sentinel string itself.
  if (withoutLeadingTime(transcript) === NO_SPEECH_DETECTED) {
    console.log(
      `[transcribeAndCreateResourcesFromZ3Audio] No speech detected in recording z3URL=${args.z3URL}; skipping AI resource creation`
    );
    // The in-person ambient scribe marks its recording with AMBIENT_SCRIBE_RECORDING_PENDING_CODING and the EHR
    // keeps the scribe in "Loading" (and keeps polling) until something replaces that coding — normally
    // createResourcesFromAiInterview, which we are skipping here. Clear the pending marker ourselves so the
    // recording settles as a played-back-only document instead of loading forever.
    if (args.existingDocumentReference) {
      await clearPendingRecordingMarker(oystehr, args.existingDocumentReference);
    }
    return 'no speech detected; skipped AI resource creation';
  }

  return createResourcesFromAiInterview(
    oystehr,
    args.encounterID,
    transcript,
    args.z3URL,
    args.duration,
    mimeType,
    args.providerUserProfile,
    args.existingDocumentReference,
    secrets,
    'ambient-scribe-summary',
    { lockExistingDocumentReference: true }
  );
}

/**
 * Swaps a pending ambient-scribe recording's type coding for the regular consult-note coding, without adding a
 * transcript or AI observations. Used when the recording turns out to be silent: the audio stays listed and
 * playable, but the EHR stops treating it as a recording still awaiting transcription.
 */
async function clearPendingRecordingMarker(
  oystehr: Oystehr,
  existingDocumentReference: DocumentReference
): Promise<void> {
  await oystehr.fhir.update<DocumentReference>(
    {
      ...existingDocumentReference,
      type: {
        coding: [VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE],
      },
    },
    { optimisticLockingVersionId: existingDocumentReference.meta?.versionId }
  );
}

const CHATBOT_TIMEOUT_MS = 10000;
const CHATBOT_MAX_RETRIES = 1;
const DEFAULT_CHATBOT_MODEL = 'claude-haiku-4-5-20251001';

interface ChatbotClientSettings {
  model: AnthropicMessagesModelId;
  temperature?: number;
  timeout?: number;
  maxTokens?: number;
  /** JSON schema the reply must follow (structured outputs). Sent as the API's output_config.format. */
  responseSchema?: Record<string, unknown>;
  /** How much the model works on the reply (low/medium/high). Sent as the API's output_config.effort; omitted = model default. */
  effort?: LlmEffort;
  /** Sent as the API's thinking.type; omitted = model default. Valid values differ per model (see Anthropic effort docs). */
  thinking?: LlmThinkingMode;
}

/**
 * No options: the shared cached client (Haiku, temperature 0).
 * Custom settings require noCache: true, so they always get their own client and never leak into the shared one.
 */
export type InvokeChatbotOptions =
  | {
      noCache?: false;
      model?: never;
      temperature?: never;
      timeout?: never;
      maxTokens?: never;
      responseSchema?: never;
      effort?: never;
      thinking?: never;
    }
  | ({ noCache: true } & ChatbotClientSettings);

const createChatbot = ({
  model,
  temperature,
  timeout = CHATBOT_TIMEOUT_MS,
  maxTokens,
  responseSchema,
  effort,
  thinking,
}: ChatbotClientSettings): ChatAnthropic =>
  new ChatAnthropic({
    model,
    temperature,
    maxTokens,
    outputConfig: {
      ...(effort ? { effort } : {}),
      ...(responseSchema ? { format: { type: 'json_schema', schema: responseSchema } } : {}),
    },
    // The SDK's ThinkingConfigParam doesn't list "between_tools" yet; the API accepts it (Sonnet 5.5).
    ...(thinking ? { thinking: { type: thinking } as AnthropicInput['thinking'] } : {}),
    maxRetries: CHATBOT_MAX_RETRIES,
    clientOptions: { timeout },
  });

export async function invokeChatbot(
  input: BaseMessageLike[],
  secrets: Secrets | null,
  options: InvokeChatbotOptions = {}
): Promise<AIMessageChunk> {
  process.env.ANTHROPIC_API_KEY = getSecret(SecretsKeys.ANTHROPIC_API_KEY, secrets);

  let client: ChatAnthropic;

  if (options.noCache) {
    client = createChatbot(options);
  } else {
    chatbot ??= createChatbot({ model: DEFAULT_CHATBOT_MODEL, temperature: 0 });
    client = chatbot;
  }

  const startedAt = Date.now();

  try {
    const response = await client.invoke(input);
    console.log(`chatbot ${client.model} responded in ${Date.now() - startedAt}ms`);
    return response;
  } catch (error) {
    console.error(`chatbot ${client.model} call failed after ${Date.now() - startedAt}ms`, error);
    throw error;
  }
}

export async function createResourcesFromAiInterview(
  oystehr: Oystehr,
  encounterID: string,
  chatTranscript: string,
  z3URL: string | null,
  duration: number | undefined,
  mimeType: string | null,
  providerUserProfile: string | null,
  existingDocumentReference: DocumentReference | undefined,
  secrets: Secrets | null,
  feature: string,
  { lockExistingDocumentReference = false }: { lockExistingDocumentReference?: boolean } = {}
): Promise<string> {
  let fields =
    'history of present illness, past medical history, past surgical history, medications history, allergies, social history, family history, hospitalizations history';
  // if there is a provider user profile, it is a recording
  const resources = (
    await oystehr.fhir.search<Encounter | Appointment | Patient>({
      resourceType: 'Encounter',
      params: [
        {
          name: '_id',
          value: encounterID,
        },
        {
          name: '_include',
          value: 'Encounter:appointment',
        },
        {
          name: '_include',
          value: 'Encounter:subject',
        },
      ],
    })
  ).unbundle();

  const encounter = resources.find((resource) => resource.resourceType === 'Encounter');
  const appointment = resources.find((resource) => resource.resourceType === 'Appointment');
  const patient = resources.find((resource) => resource.resourceType === 'Patient');

  let patientInfoDetails = undefined;

  if (patient) {
    let patientAge = undefined;
    let patientSex = undefined;
    if (patient.birthDate) {
      const birthDate = DateTime.fromISO(patient.birthDate);
      const now = DateTime.now();
      patientAge = Math.floor(now.diff(birthDate, 'years').years);
    }
    if (patient.gender) {
      patientSex = patient.gender;
    }
    patientInfoDetails = `Age: ${patientAge || 'unknown'} year old, Sex: ${patientSex || 'unknown'}`;
  }

  if (
    appointment?.serviceCategory?.find(
      (serviceCategory) =>
        serviceCategory.coding?.find(
          (coding) => coding.system === SERVICE_CATEGORY_SYSTEM && coding.code === 'workers-comp'
        )
    )
  ) {
    fields = 'mechanism of injury, ' + fields;
  }

  const source = providerUserProfile ? 'audio-recording' : 'chat';
  if (source === 'audio-recording') {
    fields = 'labs, erx, procedures, ' + fields;
  }

  // The Easy Chart narrative runs alongside the extraction. Once the extraction is done the write waits for it
  // only briefly and then goes without one, so a slow model never holds up saving the transcript.
  const narrativeAbort = new AbortController();
  const narrative = generateNarrativeBestEffort(chatTranscript, secrets, narrativeAbort.signal);
  let aiResponseString: string;
  let narrativeLines: NarrativeLine[];
  try {
    aiResponseString = await invokeChatbotVertexAI(
      [{ text: getPrompt(patientInfoDetails || 'unknown patient details', fields) + '\n' + chatTranscript }],
      secrets,
      feature,
      undefined,
      undefined,
      // The extraction also outlasts the hedged ladder's 3 s step; sequential sends it once.
      { retryMode: 'sequential', attemptTimeoutMs: EXTRACTION_ATTEMPT_TIMEOUT_MS }
    );
    narrativeLines = await settledWithin(narrative, NARRATIVE_GRACE_MS);
  } finally {
    narrativeAbort.abort();
  }
  // The extraction is PHI: log its size, not its content.
  console.log(`AI extraction response: ${aiResponseString.length} chars, source=${source}`);
  let aiResponse;
  try {
    aiResponse = JSON.parse(aiResponseString);
  } catch (error) {
    console.warn('Failed to parse AI response, attempting to fix JSON format:', error);
    aiResponse = fixAndParseJsonObjectFromString(aiResponseString);
  }

  if (!encounter) {
    throw new Error(`Encounter ID ${encounterID} not found`);
  }

  const encounterId = assertDefined(encounter.id, 'encounter.id');
  const patientId = assertDefined(getIdFromReference(encounter.subject?.reference), 'patientId');
  const requests: BatchInputRequest<DocumentReference | Observation | Condition>[] = [];
  const documentReferenceCreateUrl = existingDocumentReference?.id
    ? `DocumentReference/${existingDocumentReference.id}`
    : `urn:uuid:${uuid()}`;
  requests.push(
    existingDocumentReference
      ? updateDocumentReference(
          existingDocumentReference,
          chatTranscript,
          narrativeLines,
          lockExistingDocumentReference
        )
      : createDocumentReference(
          encounterID,
          patientId,
          providerUserProfile,
          documentReferenceCreateUrl,
          z3URL,
          chatTranscript,
          duration,
          mimeType,
          narrativeLines
        )
  );
  requests.push(...createObservations(aiResponse, documentReferenceCreateUrl, encounterId, patientId));
  // The bundle carries the transcript and the extracted resources: log the resource types only.
  console.log(
    `Transaction requests: ${requests.length} — ${requests
      .map((request) => ('resource' in request ? request.resource.resourceType : request.method))
      .join(', ')}`
  );
  const transactionBundle = await oystehr.fhir.transaction({
    requests: requests,
  });
  const createdResources = parseCreatedResourcesBundle(transactionBundle)
    .map((resource) => resource.resourceType + '/' + resource.id)
    .join(',');
  console.log('Created ' + createdResources);
  return createdResources;
}

/** How long the write waits for the narrative after the extraction is done. */
const NARRATIVE_GRACE_MS = 5_000;

/**
 * The Easy Chart narrative for this transcript, or [] when the feature is off, generation failed or it was
 * cut off. Best-effort: the client generates it on demand when it is missing, so it never blocks the write.
 */
async function generateNarrativeBestEffort(
  transcript: string,
  secrets: Secrets | null,
  signal: AbortSignal
): Promise<NarrativeLine[]> {
  if (!FEATURE_FLAGS_CONFIG.easyChartEnabled) return [];
  try {
    const { lines } = await generateNarrative(transcript, secrets, 'ai-narrative', signal);
    return lines;
  } catch (error) {
    if (signal.aborted) {
      console.log('[ai-narrative] the narrative was not ready in time; storing the transcript without one');
      return [];
    }
    console.error(`[ai-narrative] narrative generation failed; storing the transcript without one: ${error}`);
    captureException(error);
    return [];
  }
}

/** The narrative when it settles within `ms`, otherwise none. */
async function settledWithin(narrative: Promise<NarrativeLine[]>, ms: number): Promise<NarrativeLine[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<NarrativeLine[]>((resolve) => {
    timer = setTimeout(() => resolve([]), ms);
  });
  try {
    return await Promise.race([narrative, cutoff]);
  } finally {
    clearTimeout(timer);
  }
}

function createDocumentReference(
  encounterID: string,
  patientID: string,
  providerUserProfile: string | null,
  documentReferenceCreateUrl: string,
  z3URL: string | null,
  transcript: string,
  duration: number | undefined,
  mimeType: string | null,
  narrativeLines: NarrativeLine[]
): BatchInputPostRequest<DocumentReference> {
  const documentReference: DocumentReference = {
    resourceType: 'DocumentReference',
    status: 'current',
    type: {
      coding: [VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE],
    },
    category: [
      {
        coding: [
          {
            system: 'http://loinc.org',
            code: '34133-9',
            display: 'Summarization of episode note',
          },
        ],
      },
    ],
    // A provider-supplied transcript (recorded, or typed in Autochart) is labelled as a recording; only the
    // patient chat has neither audio nor a provider.
    description:
      z3URL || providerUserProfile ? DOCUMENT_REFERENCE_SUMMARY_FROM_AUDIO : DOCUMENT_REFERENCE_SUMMARY_FROM_CHAT,
    subject: {
      reference: `Patient/${patientID}`,
    },
    date: DateTime.now().toISO(),
    content: [
      ...(mimeType && z3URL
        ? [
            {
              attachment: {
                contentType: mimeType,
                url: z3URL,
                title: `Audio recording (${duration ? getFormatDuration(duration) : 'unknown'})`,
              },
            },
          ]
        : []),
      {
        attachment: {
          contentType: MIME_TYPES.TXT,
          title: 'Transcript',
          data: btoa(unescape(encodeURIComponent(transcript))),
        },
      },
    ],
    context: {
      encounter: [
        {
          reference: `Encounter/${encounterID}`,
        },
      ],
    },
    extension: [
      ...(providerUserProfile
        ? [
            {
              url: `${PUBLIC_EXTENSION_BASE_URL}/provider`,
              valueReference: {
                reference: providerUserProfile,
              },
            },
          ]
        : []),
      ...(narrativeLines.length > 0 ? [narrativeExtension(narrativeLines)] : []),
    ],
  };
  return saveResourceRequest(documentReference, documentReferenceCreateUrl);
}

function updateDocumentReference(
  existingDocumentReference: DocumentReference,
  transcript: string,
  narrativeLines: NarrativeLine[],
  lockToExistingVersion: boolean
): BatchInputPutRequest<DocumentReference> {
  const documentReference: DocumentReference = {
    ...existingDocumentReference,
    // The stored narrative always matches the stored transcript: the old one goes with the old text, and a
    // failed generation leaves none rather than a stale one. Other extensions are kept.
    extension: [
      ...(existingDocumentReference.extension ?? []).filter(
        (extension) => extension.url !== EASY_CHART_NARRATIVE_EXTENSION_URL
      ),
      ...(narrativeLines.length > 0 ? [narrativeExtension(narrativeLines)] : []),
    ],
    type: {
      coding: [VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE],
    },
    // The transcript attachment is replaced and every other one (the audio) kept, so a reprocessed
    // document never carries two transcripts.
    content: [
      ...(existingDocumentReference.content ?? []).filter(
        (content) => content.attachment?.title !== TRANSCRIPT_ATTACHMENT_TITLE
      ),
      {
        attachment: {
          contentType: MIME_TYPES.TXT,
          title: TRANSCRIPT_ATTACHMENT_TITLE,
          data: btoa(unescape(encodeURIComponent(transcript))),
        },
      },
    ],
  };
  const request = updateResourceRequest(documentReference);
  // Only one run may write a recording's results: if Oystehr delivers the recording again while a run is still
  // working, every later run sees a newer version here and its whole transaction is rejected.
  return lockToExistingVersion
    ? { ...request, ifMatch: makeOptimisticLockIfMatchHeader(existingDocumentReference) }
    : request;
}

const FIELDS_WITH_ITEMS = new Set([
  'pastMedicalHistory',
  'pastSurgicalHistory',
  'medicationsHistory',
  'allergies',
  'hospitalizationsHistory',
  'labs',
  'erx',
  'procedures',
]);

function createObservations(
  aiResponse: any,
  documentReferenceCreateUrl: string,
  encounterId: string,
  patientId: string
): BatchInputPostRequest<Observation>[] {
  return Object.entries(AI_RESPONSE_KEY_TO_FIELD).flatMap(([key, field]) => {
    if (aiResponse[key] != null) {
      const rawItems = aiResponse[key + 'Items'];
      const items: AiSuggestionItem[] | undefined =
        FIELDS_WITH_ITEMS.has(key) && Array.isArray(rawItems)
          ? rawItems
              .map((item: any) => {
                if (item && typeof item === 'object' && typeof item.display === 'string' && item.display.trim()) {
                  const display = item.display;
                  const searchTerms =
                    Array.isArray(item.searchTerms) && item.searchTerms.every((t: unknown) => typeof t === 'string')
                      ? item.searchTerms
                      : [];
                  return { display, searchTerms };
                }
                return undefined;
              })
              .filter((v: AiSuggestionItem | undefined): v is AiSuggestionItem => v != null)
          : undefined;
      return [
        saveResourceRequest(
          makeObservationResource(
            encounterId,
            patientId,
            '',
            documentReferenceCreateUrl,
            {
              field: field,
              value: aiResponse[key],
              items,
            },
            AI_OBSERVATION_META_SYSTEM,
            undefined,
            undefined,
            undefined
          )
        ),
      ];
    }
    return [];
  });
}

function getIcdTenCodesPrompt(hpiText: string | undefined, mdmText: string | undefined): string {
  const content = [];
  if (hpiText) {
    content.push(`History of Present Illness: ${hpiText}`);
  }
  if (mdmText) {
    content.push(`Medical Decision Making: ${mdmText}`);
  }

  return `Based on the following clinical notes, suggest potential ICD-10 diagnoses for a patient

${content.join('\n\n')}

Provide a JSON response with this example format. Do not include markdown formatting.

{
  "potentialDiagnoses": [
    {
      "diagnosis": "Diagnosis description",
      "icd10": "ICD-10 Code"
    }
  ]
}

Only suggest diagnoses that are supported by the clinical information provided. Provide at most 5 results. If there are not relevant results, return an empty list`;
}

export async function generateIcdTenCodesFromNotes(
  aiClient: BaseChatModel,
  hpiText: string | undefined,
  mdmText: string | undefined
): Promise<{ diagnosis: string; icd10: string }[]> {
  try {
    const prompt = getIcdTenCodesPrompt(hpiText, mdmText);
    const aiResponseString = (await aiClient.invoke([{ role: 'user', content: prompt }])).content.toString();

    // The suggestions are derived from the patient's HPI and MDM (PHI): log the size only.
    console.log(`AI ICD-10 codes response: ${aiResponseString.length} chars`);
    let aiResponse;
    try {
      aiResponse = JSON.parse(aiResponseString);
    } catch (parseError) {
      console.warn('Failed to parse AI ICD-10 response, attempting to fix JSON format:', parseError);
      aiResponse = fixAndParseJsonObjectFromString(aiResponseString);
    }

    return aiResponse.potentialDiagnoses || [];
  } catch (error) {
    console.error('Error generating ICD-10 codes:', error);
    captureException(error);
    throw error;
  }
}
