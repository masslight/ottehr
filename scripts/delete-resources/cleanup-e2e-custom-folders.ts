import { input } from '@inquirer/prompts';
import Oystehr from '@oystehr/sdk';
import { List, ListEntry } from 'fhir/r4b';
import { getAllFhirSearchPages } from '../../packages/utils/lib/fhir/getAllFhirSearchPages';
import {
  CUSTOM_FOLDER_KIND_SYSTEM,
  CUSTOM_FOLDERS_CATALOG_IDENTIFIER,
  isCustomFolderCatalogEntryDeleted,
} from '../../packages/utils/lib/fhir/list';
import { fhirApiUrlFromAuth0Audience } from '../../packages/zambdas/src/shared/helpers';

/*
 Lists (and optionally removes) the folders the EHR e2e suite left in the custom folders catalog: entries
 named "E2E Folder <ms>" or "E2E Folder Renamed <ms>", active or soft-deleted.

 An entry is kept when its timestamp is newer than --older-than-hours, so runs in progress are not
 affected, or when a patient's document List uses the folder.

 to run (lists only):
 npx tsx scripts/delete-resources/cleanup-e2e-custom-folders.ts --token=<access token> --project-id=<project id>

 options:
   --token=<token>           Oystehr access token (required; a leading "Bearer " is ignored)
   --project-id=<id>         Oystehr project id (required)
   --fhir-api=<url>          default: picked from the token's audience, else https://fhir-api.zapehr.com
   --older-than-hours=<n>    default 6
   --delete                  remove the entries after a typed "yes" confirmation
*/

const argValue = (name: string): string | undefined => {
  const arg = process.argv.find((a) => a.startsWith(`${name}=`));
  return arg?.slice(name.length + 1);
};

const requiredArg = (name: string): string => {
  const value = argValue(name);
  if (!value) throw new Error(`${name}=<value> is required`);
  return value;
};

const tokenClaims = (token: string): { exp?: number; aud?: string | string[] } => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  } catch {
    return {};
  }
};

const fhirApiFromAudiences = (audiences: string[]): string | undefined => {
  for (const audience of audiences) {
    try {
      return fhirApiUrlFromAuth0Audience(audience);
    } catch {
      continue;
    }
  }
  return undefined;
};

const TOKEN = requiredArg('--token')
  .trim()
  .replace(/^Bearer\s+/i, '');
const PROJECT_ID = requiredArg('--project-id').trim();
const TOKEN_CLAIMS = tokenClaims(TOKEN);
const TOKEN_EXPIRES = TOKEN_CLAIMS.exp ? new Date(TOKEN_CLAIMS.exp * 1000) : undefined;
const FHIR_API =
  argValue('--fhir-api') ?? fhirApiFromAudiences([TOKEN_CLAIMS.aud ?? []].flat()) ?? 'https://fhir-api.zapehr.com';
const DELETE = process.argv.includes('--delete');
const OLDER_THAN_HOURS = Number(argValue('--older-than-hours') ?? 6);
const WRITE_ATTEMPTS = 5;
const E2E_FOLDER_NAME = /^E2E Folder (?:Renamed )?(\d{13})$/;

if (TOKEN_EXPIRES && TOKEN_EXPIRES.getTime() < Date.now()) {
  throw new Error(`--token expired at ${TOKEN_EXPIRES.toISOString()}; get a fresh one`);
}
if (!Number.isFinite(OLDER_THAN_HOURS) || OLDER_THAN_HOURS < 1) {
  throw new Error('--older-than-hours must be a number >= 1');
}

const e2eFolderCreatedAt = (entry: ListEntry): number | undefined => {
  const match = entry.item?.display?.match(E2E_FOLDER_NAME);
  return match ? Number(match[1]) : undefined;
};

async function main(): Promise<void> {
  const oystehr = new Oystehr({ accessToken: TOKEN, projectId: PROJECT_ID, services: { fhirApiUrl: FHIR_API } });

  console.log(`Project:        ${PROJECT_ID}`);
  console.log(`FHIR API:       ${FHIR_API}`);
  console.log(`Token expires:  ${TOKEN_EXPIRES?.toISOString() ?? '(unknown)'}`);
  console.log(`Mode:           ${DELETE ? 'DELETE' : 'LIST ONLY'}`);

  const found = (
    await oystehr.fhir.search<List>({
      resourceType: 'List',
      params: [{ name: 'identifier', value: CUSTOM_FOLDERS_CATALOG_IDENTIFIER }],
    })
  ).unbundle()[0];
  if (!found?.id) {
    console.log('\nThis project has no custom folders catalog.');
    return;
  }
  const catalogId = found.id;

  const loadFoldersInUse = async (): Promise<Set<string | undefined>> => {
    const patientLists = await getAllFhirSearchPages<List>(
      {
        resourceType: 'List',
        params: [
          { name: 'code', value: `${CUSTOM_FOLDER_KIND_SYSTEM}|custom` },
          { name: '_elements', value: 'title,identifier' },
        ],
      },
      oystehr
    );
    return new Set(
      patientLists.flatMap((list) => [list.title, ...(list.identifier ?? []).map((id) => id.value)]).filter(Boolean)
    );
  };
  let foldersInUse = await loadFoldersInUse();

  const cutoff = Date.now() - OLDER_THAN_HOURS * 60 * 60 * 1000;
  const isRemovable = (entry: ListEntry): boolean => {
    const createdAt = e2eFolderCreatedAt(entry);
    return createdAt !== undefined && createdAt < cutoff && !foldersInUse.has(entry.item?.identifier?.value);
  };

  let catalog = await oystehr.fhir.get<List>({ resourceType: 'List', id: catalogId });
  const entries = catalog.entry ?? [];
  const e2eEntries = entries.filter((entry) => e2eFolderCreatedAt(entry) !== undefined);
  const removable = e2eEntries.filter(isRemovable);
  const softDeleted = e2eEntries.filter((entry) => isCustomFolderCatalogEntryDeleted(entry)).length;

  console.log(`\nCatalog List/${catalogId}: ${entries.length} entries`);
  console.log(
    `E2E folders: ${e2eEntries.length} (${softDeleted} soft-deleted, ${e2eEntries.length - softDeleted} active)`
  );
  console.log(
    `Kept as newer than ${OLDER_THAN_HOURS}h or used by a patient List: ${e2eEntries.length - removable.length}`
  );
  console.log(`To remove: ${removable.length}`);

  if (!DELETE) {
    console.log('\nList only; nothing changed. Re-run with --delete to remove them.');
    return;
  }
  if (removable.length === 0) return;

  console.log(`\nAbout to remove ${removable.length} entries from the catalog of project ${PROJECT_ID}.`);
  await input({
    message: 'Type "yes" to confirm:',
    validate: (val) => val === 'yes' || 'Please type "yes" to confirm',
  });

  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt++) {
    foldersInUse = await loadFoldersInUse();
    const kept = (catalog.entry ?? []).filter((entry) => !isRemovable(entry));
    if (kept.length === (catalog.entry ?? []).length) {
      console.log('\nNothing left to remove.');
      return;
    }
    try {
      await oystehr.fhir.update<List>(
        { ...catalog, entry: kept },
        { optimisticLockingVersionId: catalog.meta?.versionId }
      );
      console.log(`\nDone. Removed ${(catalog.entry ?? []).length - kept.length} entries.`);
      return;
    } catch (error) {
      if ((error as { code?: unknown }).code !== 412 || attempt === WRITE_ATTEMPTS) throw error;
      console.log('The catalog changed meanwhile; re-reading it and retrying.');
      catalog = await oystehr.fhir.get<List>({ resourceType: 'List', id: catalogId });
    }
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  if (error?.code === 401) {
    console.error(
      `\n${FHIR_API} rejected the token. Check that it is the raw access token, is not expired, and was issued ` +
        `for the same Oystehr environment and project as --project-id=${PROJECT_ID}.`
    );
  }
  process.exit(1);
});
