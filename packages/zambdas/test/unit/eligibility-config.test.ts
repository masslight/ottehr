import Oystehr from '@oystehr/sdk';
import { Basic } from 'fhir/r4b';
import {
  ELIGIBILITY_CONFIG_BASIC_TAG,
  ELIGIBILITY_CONFIG_JSON_EXTENSION_URL,
} from 'utils/lib/utils/eligibility-config';
import { describe, expect, it, vi } from 'vitest';
import { indexEligibilityChecks } from '../../src/shared/adhoc-datasets/eligibility-checks';
import { getEligibilityConfigPayload, saveEligibilityConfig } from '../../src/shared/eligibility-config';

const storedBasic = (valueString: string, versionId = '3'): Basic => ({
  resourceType: 'Basic',
  id: 'config-basic',
  meta: { versionId, tag: [ELIGIBILITY_CONFIG_BASIC_TAG] },
  code: { coding: [ELIGIBILITY_CONFIG_BASIC_TAG] },
  extension: [{ url: ELIGIBILITY_CONFIG_JSON_EXTENSION_URL, valueString }],
});

const mockOystehr = (existing: Basic[]): { oystehr: Oystehr; create: any; update: any } => {
  const create = vi.fn(async (resource: Basic) => ({ ...resource, id: 'created-basic' }));
  const update = vi.fn(async (resource: Basic) => resource);
  const search = vi.fn(async () => ({ unbundle: () => existing }));
  return { oystehr: { fhir: { search, create, update } } as unknown as Oystehr, create, update };
};

const savedJson = (resource: Basic): unknown =>
  JSON.parse(resource.extension!.find((e) => e.url === ELIGIBILITY_CONFIG_JSON_EXTENSION_URL)!.valueString!);

describe('getEligibilityConfigPayload', () => {
  it('returns Urgent Care as the only and primary service type when nothing was saved', async () => {
    const { oystehr } = mockOystehr([]);
    expect(await getEligibilityConfigPayload(oystehr)).toEqual({ shortListCodes: ['UC'], primaryCode: 'UC' });
  });

  it('returns the saved config', async () => {
    const saved = { shortListCodes: ['98', 'UC'], primaryCode: '98' };
    const { oystehr } = mockOystehr([storedBasic(JSON.stringify(saved))]);
    expect(await getEligibilityConfigPayload(oystehr)).toEqual(saved);
  });
});

describe('saveEligibilityConfig', () => {
  it('creates the config resource once when none exists', async () => {
    const { oystehr, create, update } = mockOystehr([]);

    await saveEligibilityConfig(oystehr, { shortListCodes: ['UC', '98'], primaryCode: '98' });

    expect(update).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ resourceType: 'Basic', meta: { tag: [ELIGIBILITY_CONFIG_BASIC_TAG] } }),
      {
        ifNoneExist: [
          { name: '_tag', value: `${ELIGIBILITY_CONFIG_BASIC_TAG.system}|${ELIGIBILITY_CONFIG_BASIC_TAG.code}` },
        ],
      }
    );
    expect(savedJson(create.mock.calls[0][0])).toEqual({ shortListCodes: ['UC', '98'], primaryCode: '98' });
  });

  it('overwrites the existing resource under its version lock', async () => {
    const { oystehr, create, update } = mockOystehr([
      storedBasic(JSON.stringify({ shortListCodes: ['UC'], primaryCode: 'UC' }), '7'),
    ]);

    await saveEligibilityConfig(oystehr, { shortListCodes: ['96'], primaryCode: '96' });

    expect(create).not.toHaveBeenCalled();
    const [resource, options] = update.mock.calls[0];
    expect(resource.id).toBe('config-basic');
    expect(options).toEqual({ optimisticLockingVersionId: '7' });
    expect(savedJson(resource)).toEqual({ shortListCodes: ['96'], primaryCode: '96' });
  });

  it('writes its config over a resource another save created first', async () => {
    const { oystehr, create, update } = mockOystehr([]);
    create.mockImplementationOnce(async () =>
      storedBasic(JSON.stringify({ shortListCodes: ['UC'], primaryCode: 'UC' }), '1')
    );

    await saveEligibilityConfig(oystehr, { shortListCodes: ['98'], primaryCode: '98' });

    const [resource, options] = update.mock.calls[0];
    expect(options).toEqual({ optimisticLockingVersionId: '1' });
    expect(savedJson(resource)).toEqual({ shortListCodes: ['98'], primaryCode: '98' });
  });
});

describe('indexEligibilityChecks', () => {
  it('reports copays for the configured primary service type', async () => {
    const { oystehr } = mockOystehr([storedBasic(JSON.stringify({ shortListCodes: ['UC', '98'], primaryCode: '98' }))]);

    expect((await indexEligibilityChecks(oystehr, [])).copayServiceTypeCode).toBe('98');
  });

  it('falls back to Urgent Care copays when the config cannot be read', async () => {
    const oystehr = { fhir: { search: vi.fn().mockRejectedValue(new Error('403')) } } as unknown as Oystehr;

    expect((await indexEligibilityChecks(oystehr, [])).copayServiceTypeCode).toBe('UC');
  });
});
