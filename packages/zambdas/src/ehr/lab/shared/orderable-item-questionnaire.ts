import Oystehr, { LabOrderableItemQuestionnaireGetParams } from '@oystehr/sdk';
import { Questionnaire } from 'fhir/r4b';
import { OYSTEHR_LAB_API_BASE } from 'utils/lib/types/data/labs/labs.constants';
import { wasRefused, watchResponseStatus } from '../../../shared/response-status';

const QUESTIONNAIRE_PATH =
  /^\/canonical-questionnaire\/lab\/([^/]+)\/compendium\/([^/]+)\/item\/([^/]+)\/questionnaire$/;

/**
 * The orderable item whose AOE questionnaire a URL names, as the SDK's Labs call takes it. An order keeps the URL of
 * its questionnaire (`QuestionnaireResponse.questionnaire`, from the orderable item it was made for), and the Labs
 * API serves that questionnaire at the URL.
 *
 * Any other URL is refused: the request carries the zambda's token, and the URL is read from data.
 */
export function parseOrderableItemQuestionnaireUrl(questionnaireUrl: string): LabOrderableItemQuestionnaireGetParams {
  const invalid = (): Error => new Error(`Not the URL of a Labs API questionnaire: ${questionnaireUrl}`);
  const labsApi = new URL(OYSTEHR_LAB_API_BASE);
  let url: URL;
  try {
    url = new URL(questionnaireUrl);
  } catch {
    throw invalid();
  }
  if (url.origin !== labsApi.origin || !url.pathname.startsWith(`${labsApi.pathname}/`) || url.hash) throw invalid();
  const match = QUESTIONNAIRE_PATH.exec(url.pathname.slice(labsApi.pathname.length));
  // primaryId is the one thing the Labs API takes besides the path. Anything else could not be sent on.
  const query = [...url.searchParams.keys()];
  if (!match || query.length > 1 || query.some((name) => name !== 'primaryId')) throw invalid();

  let labGuid: string, compendiumVersion: string, itemCode: string;
  try {
    // The SDK encodes each of these itself.
    [labGuid, compendiumVersion, itemCode] = match.slice(1).map(decodeURIComponent);
  } catch {
    throw invalid();
  }
  const primaryId = url.searchParams.get('primaryId');
  return { labGuid, compendiumVersion, itemCode, ...(primaryId !== null && { primaryId }) };
}

/** The AOE questionnaire at a URL an order names, read from the Labs API with the given token. */
export async function getOrderableItemQuestionnaire(
  questionnaireUrl: string,
  m2mToken: string
): Promise<Questionnaire> {
  const item = parseOrderableItemQuestionnaireUrl(questionnaireUrl);
  // The callers hold a token, not a client. The Labs API is the same for every project, at the SDK's own URL.
  const responses = watchResponseStatus();
  const { lab } = new Oystehr({ accessToken: m2mToken, fetch: responses.fetch });
  try {
    return await lab.orderableItemQuestionnaireGet(item);
  } catch (error) {
    const status = responses.status();
    if (!wasRefused(status)) throw error;
    throw new Error(`Failed to fetch Questionnaire at ${questionnaireUrl}: ${status}`);
  }
}
