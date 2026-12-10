import Oystehr from '@oystehr/sdk';
import { Basic } from 'fhir/r4b';
import { getExtensionValue } from 'utils/lib/fhir/helpers';
import { EligibilityConfig } from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import {
  ELIGIBILITY_CONFIG_BASIC_TAG,
  ELIGIBILITY_CONFIG_JSON_EXTENSION_URL,
  parseEligibilityConfigOrDefault,
} from 'utils/lib/utils/eligibility-config';

const ELIGIBILITY_CONFIG_TAG_PARAM = {
  name: '_tag',
  value: `${ELIGIBILITY_CONFIG_BASIC_TAG.system}|${ELIGIBILITY_CONFIG_BASIC_TAG.code}`,
};

async function findEligibilityConfigBasic(oystehr: Oystehr): Promise<Basic | undefined> {
  const results = (await oystehr.fhir.search<Basic>({ resourceType: 'Basic', params: [ELIGIBILITY_CONFIG_TAG_PARAM] }))
    .unbundle()
    .filter((r): r is Basic => r.resourceType === 'Basic');

  if (results.length > 1) {
    console.warn(
      `Found ${results.length} eligibility-config Basics (expected 1). Using the first. IDs: ${results
        .map((r) => r.id)
        .join(', ')}`
    );
  }

  return results[0];
}

export async function getEligibilityConfigPayload(oystehr: Oystehr): Promise<EligibilityConfig> {
  const basic = await findEligibilityConfigBasic(oystehr);
  return parseEligibilityConfigOrDefault(
    getExtensionValue(basic, ELIGIBILITY_CONFIG_JSON_EXTENSION_URL, 'valueString')
  );
}

const updateEligibilityConfigBasic = async (oystehr: Oystehr, basic: Basic, existing: Basic): Promise<void> => {
  await oystehr.fhir.update<Basic>(
    { ...basic, id: existing.id! },
    existing.meta?.versionId ? { optimisticLockingVersionId: existing.meta.versionId } : undefined
  );
};

export async function saveEligibilityConfig(oystehr: Oystehr, config: EligibilityConfig): Promise<void> {
  const existing = await findEligibilityConfigBasic(oystehr);

  const serializedConfig = JSON.stringify({ shortListCodes: config.shortListCodes, primaryCode: config.primaryCode });
  const basic: Basic = {
    resourceType: 'Basic',
    meta: { tag: [ELIGIBILITY_CONFIG_BASIC_TAG] },
    code: { coding: [ELIGIBILITY_CONFIG_BASIC_TAG] },
    extension: [{ url: ELIGIBILITY_CONFIG_JSON_EXTENSION_URL, valueString: serializedConfig }],
  };

  if (existing) {
    await updateEligibilityConfigBasic(oystehr, basic, existing);
    return;
  }

  const created = await oystehr.fhir.create<Basic>(basic, { ifNoneExist: [ELIGIBILITY_CONFIG_TAG_PARAM] });

  if (getExtensionValue(created, ELIGIBILITY_CONFIG_JSON_EXTENSION_URL, 'valueString') !== serializedConfig) {
    await updateEligibilityConfigBasic(oystehr, basic, created);
  }
}
