import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getOrderableItemQuestionnaire,
  parseOrderableItemQuestionnaireUrl,
} from '../../src/ehr/lab/shared/orderable-item-questionnaire';

const LABS_API = 'https://labs-api.zapehr.com/v1';
const QUESTIONNAIRE_URL = `${LABS_API}/canonical-questionnaire/lab/790b282d-77e9-4697-9f59-0cef8238033a/compendium/IEwOD5aYRdOOdp_miWkefa04RuJAMJ_c/item/57021-8/questionnaire`;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('parseOrderableItemQuestionnaireUrl', () => {
  it('reads the lab, the compendium version and the item code', () => {
    expect(parseOrderableItemQuestionnaireUrl(QUESTIONNAIRE_URL)).toEqual({
      labGuid: '790b282d-77e9-4697-9f59-0cef8238033a',
      compendiumVersion: 'IEwOD5aYRdOOdp_miWkefa04RuJAMJ_c',
      itemCode: '57021-8',
    });
  });

  it('decodes an item code and keeps a primaryId', () => {
    const url = `${LABS_API}/canonical-questionnaire/lab/lab-1/compendium/v1/item/CBC%2FDIFF%20A/questionnaire?primaryId=p-1`;

    expect(parseOrderableItemQuestionnaireUrl(url)).toEqual({
      labGuid: 'lab-1',
      compendiumVersion: 'v1',
      itemCode: 'CBC/DIFF A',
      primaryId: 'p-1',
    });
  });

  it.each([
    ['another host', 'https://fhir.example.com/Questionnaire/aoe'],
    ['a host that only starts like the Labs API', QUESTIONNAIRE_URL.replace('zapehr.com', 'zapehr.com.evil.test')],
    ['the Labs API named as the user of another host', QUESTIONNAIRE_URL.replace('https://', 'https://evil.test#@')],
    ['another Labs API path', `${LABS_API}/orderableItem?labIds=lab-1`],
    ['a path that climbs out of the questionnaire', QUESTIONNAIRE_URL.replace('/questionnaire', '/../../../../route')],
    ['a query the Labs API does not take', `${QUESTIONNAIRE_URL}?_format=xml`],
    ['a fragment', `${QUESTIONNAIRE_URL}#x`],
    ['an item code that is not valid encoding', QUESTIONNAIRE_URL.replace('57021-8', '%E0%A4%A')],
    ['plain http', QUESTIONNAIRE_URL.replace('https://', 'http://')],
    ['no URL at all', 'not a url'],
  ])('refuses %s', (_what, url) => {
    expect(() => parseOrderableItemQuestionnaireUrl(url)).toThrow('Not the URL of a Labs API questionnaire');
  });
});

describe('getOrderableItemQuestionnaire', () => {
  const questionnaire = { resourceType: 'Questionnaire', status: 'active', item: [{ linkId: 'a', type: 'text' }] };
  const fetchMock = vi.fn(async (_request: Request) => json(questionnaire));

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => json(questionnaire));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the questionnaire at the URL, with the token it is given', async () => {
    await expect(getOrderableItemQuestionnaire(QUESTIONNAIRE_URL, 'm2m-token')).resolves.toEqual(questionnaire);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0];
    expect(request.url).toBe(QUESTIONNAIRE_URL);
    expect(request.method).toBe('GET');
    expect(request.headers.get('authorization')).toBe('Bearer m2m-token');
  });

  it('asks for the same URL when the item code is encoded and a primaryId is named', async () => {
    const url = `${LABS_API}/canonical-questionnaire/lab/lab-1/compendium/v1/item/CBC%2FDIFF%20A/questionnaire?primaryId=p-1`;

    await getOrderableItemQuestionnaire(url, 'm2m-token');

    expect(fetchMock.mock.calls[0][0].url).toBe(url);
  });

  it('sends the token nowhere when the URL is not the Labs API', async () => {
    await expect(
      getOrderableItemQuestionnaire('https://fhir.example.com/Questionnaire/aoe', 'm2m-token')
    ).rejects.toThrow('Not the URL of a Labs API questionnaire: https://fhir.example.com/Questionnaire/aoe');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails with the URL and the HTTP status when the Labs API refuses', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'Not found', code: '4040' }, 404));

    await expect(getOrderableItemQuestionnaire(QUESTIONNAIRE_URL, 'm2m-token')).rejects.toThrow(
      `Failed to fetch Questionnaire at ${QUESTIONNAIRE_URL}: 404`
    );
  });
});
