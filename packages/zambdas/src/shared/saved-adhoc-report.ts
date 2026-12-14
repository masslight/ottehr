import Oystehr, { User } from '@oystehr/sdk';
import { Basic } from 'fhir/r4b';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { defaultLayerSelection } from 'utils/lib/types/adhoc/datasets/meta';
import { StartAdHocReportInput } from 'utils/lib/types/adhoc/generation/report-task';
import {
  SavedAdHocReport,
  SavedAdHocReportDefinition,
  SavedAdHocReportDefinitionSchema,
} from 'utils/lib/types/adhoc/saved/saved.types';
import { AD_HOC_REPORT_VIEW_ROLES } from 'utils/lib/types/api/adhoc-report-access';
import { isRoleType, RoleType } from 'utils/lib/types/api/user.types';
import { NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { userHasRole } from './auth';

// A saved ad-hoc report is one FHIR Basic resource: Basic.code classifies it (so list is a `code`
// search), and the whole definition rides as a single JSON blob in one extension. Practice-wide —
// no patient/author scoping — matching the rest of the admin configuration.
export const SAVED_ADHOC_REPORT_SYSTEM = `${PRIVATE_EXTENSION_BASE_URL}/saved-adhoc-report`;
export const SAVED_ADHOC_REPORT_CODE = 'saved-adhoc-report';
const DEFINITION_EXTENSION_URL = `${PRIVATE_EXTENSION_BASE_URL}/saved-adhoc-report-definition`;
const ROLE_EXTENSION_URL = `${PRIVATE_EXTENSION_BASE_URL}/saved-adhoc-report-role`;

export function makeSavedAdHocReportBasic(definition: SavedAdHocReportDefinition, roles: RoleType[]): Basic {
  return {
    resourceType: 'Basic',
    code: { coding: [{ system: SAVED_ADHOC_REPORT_SYSTEM, code: SAVED_ADHOC_REPORT_CODE }] },
    extension: [
      { url: DEFINITION_EXTENSION_URL, valueString: JSON.stringify(definition) },
      ...roles.map((role) => ({ url: ROLE_EXTENSION_URL, valueCode: role })),
    ],
  };
}

// Confirm a Basic id actually belongs to a saved ad-hoc report BEFORE updating or deleting it.
// The id comes from the client; without this an update/delete could overwrite or destroy an
// unrelated Basic (billing tag, support-dialog config, progress-note config). Searches by id
// scoped to the saved-report code, so a non-matching id returns no result.
async function findSavedAdHocReportBasic(oystehr: Oystehr, reportId: string): Promise<Basic | undefined> {
  const bundle = await oystehr.fhir.search<Basic>({
    resourceType: 'Basic',
    params: [
      { name: '_id', value: reportId },
      { name: 'code', value: `${SAVED_ADHOC_REPORT_SYSTEM}|${SAVED_ADHOC_REPORT_CODE}` },
    ],
  });
  return bundle.unbundle()[0];
}

export async function savedAdHocReportExists(oystehr: Oystehr, reportId: string): Promise<boolean> {
  return !!(await findSavedAdHocReportBasic(oystehr, reportId));
}

export async function requireAdHocDatasetAccess(
  oystehr: Oystehr,
  user: User,
  input: StartAdHocReportInput
): Promise<void> {
  if (userHasRole(user, AD_HOC_REPORT_VIEW_ROLES)) return;

  const basic = input.savedReportId ? await findSavedAdHocReportBasic(oystehr, input.savedReportId) : undefined;
  const report = basic ? parseSavedAdHocReportBasic(basic) : null;
  if (!report || report.datasetId !== input.datasetId || !userHasRole(user, report.roles)) {
    throw NOT_AUTHORIZED;
  }

  const savedLayers = report.criteria.options ?? defaultLayerSelection(report.datasetId);
  if (Object.entries(input.options ?? {}).some(([layer, enabled]) => enabled && !savedLayers[layer])) {
    throw NOT_AUTHORIZED;
  }
}

// null when the resource isn't a well-formed saved report (missing id, unparseable blob, or a blob
// that doesn't match the definition schema) so callers can filter it out rather than surface a
// broken tile — or crash the whole list when e.g. a name-less report hits a name sort.
export function parseSavedAdHocReportBasic(basic: Basic): SavedAdHocReport | null {
  const raw = basic.extension?.find((e) => e.url === DEFINITION_EXTENSION_URL)?.valueString;
  if (!raw || !basic.id) return null;
  try {
    const parsed = SavedAdHocReportDefinitionSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const roles = (basic.extension ?? []).flatMap((e) =>
      e.url === ROLE_EXTENSION_URL && e.valueCode && isRoleType(e.valueCode) ? [e.valueCode] : []
    );
    return {
      ...parsed.data,
      id: basic.id,
      updatedAt: basic.meta?.lastUpdated,
      roles: [...new Set([...AD_HOC_REPORT_VIEW_ROLES, ...roles])],
    };
  } catch {
    return null;
  }
}
