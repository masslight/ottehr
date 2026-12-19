import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import { Coding, List, ListEntry, Medication } from 'fhir/r4b';
import {
  isVersionConflictError,
  makeOptimisticLockIfMatchHeader,
  withVersionConflictRetries,
} from 'utils/lib/fhir/helpers';
import {
  getMedicationCvx,
  isVaccineCatalogMedication,
  makeMedicationInventoryExtension,
} from 'utils/lib/fhir/medication-inventory';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { ottehrCodeSystemUrl } from 'utils/lib/fhir/systemUrls';
import { CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import {
  CreateInHouseMedicationRequestSchema,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_MEDICATION_TYPE_CODE,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_DISPENSABLE_DRUG_ID,
  MEDICATION_DISPENSABLE_DRUG_ID_FOR_INTERACTIONS,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { RoleType } from 'utils/lib/types/api/user.types';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { APIError, INVALID_INPUT_ERROR, VACCINE_CATALOG_CONFLICT_ERROR } from 'utils/lib/types/errors';
import { z } from 'zod';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { wrapHandler } from '../../../../shared/sentry';
import { ZambdaInput } from '../../../../shared/types/common';
import { validateWithSchema } from '../../../../shared/validation';

let m2mToken: string;

export const index = wrapHandler(
  'admin-create-in-house-medication',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    const params = validateWithSchema(CreateInHouseMedicationRequestSchema, input);
    const { secrets } = params;

    await requireUserWithRole(getUserToken(input), secrets, [RoleType.Administrator, RoleType.CustomerSupport]);

    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);

    const oystehr = createClinicalOystehrClient(m2mToken, secrets);
    console.log('Created Oystehr client');

    const response = await performEffect(oystehr, params);
    return {
      statusCode: 200,
      body: JSON.stringify(response),
    };
  }
);

export const VACCINE_CATALOG_LIST_TAG_SYSTEM = ottehrCodeSystemUrl('vaccine-catalog-list');

export const findVaccineCatalogList = async (oystehr: Oystehr): Promise<List> => {
  const lists = (
    await oystehr.fhir.search<List>({
      resourceType: 'List',
      params: [{ name: '_tag', value: `${VACCINE_CATALOG_LIST_TAG_SYSTEM}|` }],
    })
  ).unbundle();
  if (lists.length !== 1) throw new Error(`Expected one vaccine catalog List, found ${lists.length}`);
  return lists[0];
};

const createVaccine = async (oystehr: Oystehr, cvx: string): Promise<Medication> => {
  const vaccine = findCvxVaccine(cvx);
  if (!vaccine) throw INVALID_INPUT_ERROR(`CVX ${cvx} is not in the vaccine list`);
  const listsCvx = (entry: ListEntry): boolean =>
    entry.item.identifier?.system === CVX_CODE_SYSTEM_URL && entry.item.identifier.value === cvx;
  const listingConflict = (listings: ListEntry[], match?: Medication): APIError => {
    console.error(
      `CVX ${cvx} has vaccine catalog List entries [${listings
        .map((entry) => entry.item.reference)
        .join(', ')}] that do not match its catalog entry ${match ? `Medication/${match.id}` : '(none)'}`
    );
    return VACCINE_CATALOG_CONFLICT_ERROR(
      `${vaccine.name} has a conflicting entry in the vaccine catalog, so it can't be added. Contact support to correct it.`
    );
  };
  let catalogListId: string | undefined;
  try {
    return await withVersionConflictRetries(
      async () => {
        const catalogList = catalogListId
          ? await oystehr.fhir.get<List>({ resourceType: 'List', id: catalogListId })
          : await findVaccineCatalogList(oystehr);
        catalogListId = catalogList.id;
        const listings = (catalogList.entry ?? []).filter(listsCvx);
        const listedIds = listings.map((entry) => getIdFromReference(entry.item.reference, 'Medication'));
        if (listedIds.length > 1 || listedIds.some((id) => !id)) throw listingConflict(listings);
        const [listedId] = listedIds;
        const found = (
          await oystehr.fhir.search<Medication>({
            resourceType: 'Medication',
            params: [
              { name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` },
              { name: 'code', value: `${CVX_CODE_SYSTEM_URL}|${cvx}` },
            ],
          })
        ).unbundle();
        const listedFound = found.some((medication) => medication.id === listedId);
        const listed =
          listedId && !listedFound
            ? await oystehr.fhir
                .get<Medication>({ resourceType: 'Medication', id: listedId })
                .catch((error: { code?: unknown }) => {
                  if (error?.code !== 410) throw error;
                  console.warn(`The vaccine catalog List names deleted Medication/${listedId} for CVX ${cvx}`);
                  return undefined;
                })
            : undefined;
        const matches = [...found, ...(listed ? [listed] : [])].filter(
          (medication) => isVaccineCatalogMedication(medication) && getMedicationCvx(medication) === cvx
        );
        if (matches.length > 1) {
          console.error(
            `CVX ${cvx} has ${matches.length} vaccine catalog entries: ${matches
              .map((medication) => `Medication/${medication.id}`)
              .join(', ')}`
          );
          throw VACCINE_CATALOG_CONFLICT_ERROR(
            `${vaccine.name} is in the vaccine catalog more than once, so it can't be added. Contact support to remove the extra entry.`
          );
        }
        const [match] = matches;
        const registered = Boolean(listedId) && (listedFound || Boolean(listed));
        if (registered && listedId !== match?.id) throw listingConflict(listings, match);
        if (match?.status === 'active' && registered) return match;

        const medicationUrn = `urn:uuid:${randomUUID()}`;
        const writeMedication: BatchInputRequest<Medication> | undefined = !match
          ? {
              method: 'POST',
              url: '/Medication',
              fullUrl: medicationUrn,
              resource: {
                resourceType: 'Medication',
                identifier: [
                  { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
                  { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: vaccine.name },
                ],
                status: 'active',
                code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: vaccine.cvx, display: vaccine.fullName }] },
                extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
              },
            }
          : match.status === 'active'
          ? undefined
          : {
              method: 'PATCH',
              url: `/Medication/${match.id}`,
              operations: [{ op: match.status ? 'replace' : 'add', path: '/status', value: 'active' }],
            };
        const listing: ListEntry = {
          item: {
            reference: match ? `Medication/${match.id}` : medicationUrn,
            identifier: { system: CVX_CODE_SYSTEM_URL, value: cvx },
          },
        };
        const result = await oystehr.fhir.transaction<Medication | List>({
          requests: [
            ...(writeMedication ? [writeMedication] : []),
            {
              method: 'PUT',
              url: `/List/${catalogList.id}`,
              resource: { ...catalogList, entry: [...(catalogList.entry ?? []).filter((e) => !listsCvx(e)), listing] },
              ifMatch: makeOptimisticLockIfMatchHeader(catalogList),
            },
          ],
        });
        return writeMedication ? (result.entry?.[0]?.resource as Medication) : match;
      },
      {
        onConflict: (attempt) =>
          console.log(
            `The vaccine catalog changed while adding CVX ${cvx}, re-reading it and retrying (attempt ${attempt})`
          ),
      }
    );
  } catch (error) {
    if (!isVersionConflictError(error)) throw error;
    throw VACCINE_CATALOG_CONFLICT_ERROR(
      'The vaccine catalog was being changed by someone else at the same time. Please try again.'
    );
  }
};

export const performEffect = async (
  oystehr: Oystehr,
  params: z.output<typeof CreateInHouseMedicationRequestSchema>
): Promise<Medication> =>
  params.vaccine
    ? createVaccine(oystehr, params.vaccine.cvx)
    : createMedication(oystehr, params.name, params.ndc, params.medispanID, params.medispanIDForInteractions);

const createMedication = async (
  oystehr: Oystehr,
  name: string,
  ndc: string | undefined,
  medispanID: string,
  medispanIDForInteractions?: string
): Promise<Medication> => {
  const coding: Coding[] = [];
  if (ndc) {
    coding.push({ system: CODE_SYSTEM_NDC, code: ndc });
  }
  coding.push({
    system: MEDICATION_DISPENSABLE_DRUG_ID,
    code: medispanID,
  });
  if (medispanIDForInteractions) {
    coding.push({
      system: MEDICATION_DISPENSABLE_DRUG_ID_FOR_INTERACTIONS,
      code: medispanIDForInteractions,
    });
  }
  const medication = await oystehr.fhir.create<Medication>({
    resourceType: 'Medication',
    identifier: [
      {
        system: MEDICATION_TYPE_SYSTEM,
        value: INVENTORY_MEDICATION_TYPE_CODE,
      },
      {
        system: MEDICATION_IDENTIFIER_NAME_SYSTEM,
        value: name,
      },
    ],
    status: 'active',
    code: { coding: coding },
  });
  return medication;
};
