import Oystehr from '@oystehr/sdk';
import type { Location } from 'fhir/r4b';
import { BILLING_RESOURCE_TAG } from 'utils/lib/fhir/constants';

export const searchClinicalLocationsByName = async (oystehr: Oystehr, name: string): Promise<Location[]> =>
  (
    await oystehr.fhir.search<Location>({
      resourceType: 'Location',
      params: [
        { name: 'name:exact', value: name },
        { name: '_tag:not', value: `${BILLING_RESOURCE_TAG.system}|${BILLING_RESOURCE_TAG.code}` },
        { name: '_count', value: '20' },
      ],
    })
  )
    .unbundle()
    .filter((location) => location.name === name);

export const findClinicalLocationByName = async (oystehr: Oystehr, name: string): Promise<Location | undefined> =>
  (await searchClinicalLocationsByName(oystehr, name)).find((location) => location.status !== 'inactive');
