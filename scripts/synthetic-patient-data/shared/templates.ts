import Oystehr from '@oystehr/sdk';
import type { List } from 'fhir/r4b';
import { GLOBAL_TEMPLATE_IN_PERSON_CODE_SYSTEM, OTTEHR_CODE_SYSTEM_BASE_URL } from 'utils/lib/fhir/constants';
import { searchAllPages } from './oystehr-client';

const GLOBAL_TEMPLATE_CODE_SYSTEMS = [
  GLOBAL_TEMPLATE_IN_PERSON_CODE_SYSTEM,
  `${OTTEHR_CODE_SYSTEM_BASE_URL}/global-template-telemed`,
];

export const findGlobalTemplateLists = async (o: Oystehr): Promise<List[]> =>
  (
    await Promise.all(
      GLOBAL_TEMPLATE_CODE_SYSTEMS.map((system) =>
        searchAllPages<List>(o, 'List', [{ name: 'code', value: `${system}|` }])
      )
    )
  ).flat();
