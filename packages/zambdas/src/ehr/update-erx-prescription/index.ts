import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { MedicationRequest, MedicationStatement, Practitioner, Provenance } from 'fhir/r4b';
import { ERX_MEDICATION_META_TAG_CODE, PRESCRIBED_MEDICATION_META_TAG_CODE } from 'utils/lib/fhir/constants';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { UpdateErxPrescriptionResponse } from 'utils/lib/types/api/erx.types';
import { ALL_EHR_STAFF_ROLES } from 'utils/lib/types/api/user.types';
import { NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../shared/auth';
import { chartDataResourceHasMetaTagByCode, makePrescriptionStatementDTO } from '../../shared/chart-data';
import { createClinicalOystehrClient, getPatchBinary } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { makeStaffNote, makeStatusProvenance, staffNoteApplied, staffNotePatch, StatementAuthor } from './helpers';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'update-erx-prescription';

// Marks a prescribed medication active or inactive and keeps the staff note on it, on the MedicationStatement the eRx
// service made for the prescription (never on the MedicationRequest, which is the service's). Every role that works in
// the chart may (ALL_EHR_STAFF_ROLES). The prescription is found by its id and the eRx tag alone; a missing one gets
// the same error as a refused role, so the endpoint can't tell a caller whether a prescription exists. The statement
// is found from the prescription (none yet gets that error too), and patched so nothing the service set is touched.
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  const user = await requireUserWithRole(getUserToken(input), params.secrets, ALL_EHR_STAFF_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  const medicationRequest = await oystehr.fhir
    .search<MedicationRequest>({
      resourceType: 'MedicationRequest',
      params: [
        { name: '_id', value: params.medicationRequestId },
        { name: '_tag', value: ERX_MEDICATION_META_TAG_CODE },
      ],
    })
    .then((bundle) => bundle.unbundle().find((candidate) => candidate.id === params.medicationRequestId));
  if (!medicationRequest || !medicationRequest.subject?.reference) throw NOT_AUTHORIZED;

  // The FHIR server has no based-on search for statements: the visit's (or the patient's) prescribed ones, then the
  // one based on this prescription.
  const scope = medicationRequest.encounter?.reference
    ? { name: 'context', value: medicationRequest.encounter.reference }
    : { name: 'subject', value: medicationRequest.subject.reference };
  const statement = await oystehr.fhir
    .search<MedicationStatement>({
      resourceType: 'MedicationStatement',
      params: [scope, { name: '_tag', value: PRESCRIBED_MEDICATION_META_TAG_CODE }],
    })
    .then((bundle) =>
      bundle
        .unbundle()
        .find(
          (candidate) =>
            chartDataResourceHasMetaTagByCode(candidate, PRESCRIBED_MEDICATION_META_TAG_CODE) &&
            candidate.basedOn?.some(
              (basedOn) => basedOn.reference === `MedicationRequest/${params.medicationRequestId}`
            )
        )
    );
  // The same error again, so a caller can't tell a real eRx prescription (one with no statement yet) from a missing id.
  if (!statement?.id) throw NOT_AUTHORIZED;

  const provenances = await oystehr.fhir
    .search<Provenance>({
      resourceType: 'Provenance',
      params: [{ name: 'target', value: `MedicationStatement/${statement.id}` }],
    })
    .then((bundle) => bundle.unbundle());

  const author = await statementAuthor(oystehr, user.profile);
  const now = new Date().toISOString();
  const operations: Operation[] = [];
  const statusChanged = params.status !== undefined && params.status !== statement.status;
  if (statusChanged) operations.push({ op: 'replace', path: '/status', value: params.status });
  const note = params.note === undefined ? undefined : params.note.trim() || undefined;
  const staffNote = note ? makeStaffNote(note, author, now) : undefined;
  if (params.note !== undefined) operations.push(...staffNotePatch(statement, staffNote));

  const provenance = statusChanged ? makeStatusProvenance(statement.id, author, now) : undefined;
  if (operations.length) {
    // One transaction: the status never changes without who changed it.
    await oystehr.fhir.transaction({
      requests: [
        getPatchBinary({ resourceType: 'MedicationStatement', resourceId: statement.id, patchOperations: operations }),
        ...(provenance ? [{ method: 'POST' as const, url: '/Provenance', resource: provenance }] : []),
      ],
    });
  }

  const updated: MedicationStatement = {
    ...statement,
    ...(statusChanged ? { status: params.status! } : {}),
    ...(params.note !== undefined ? { note: staffNoteApplied(statement, staffNote) } : {}),
  };
  const response: UpdateErxPrescriptionResponse = {
    statement: makePrescriptionStatementDTO(updated, provenance ? [...provenances, provenance] : provenances),
  };
  return { statusCode: 200, body: JSON.stringify(response) };
});

/** The signed-in practitioner, named as the table names prescribers ("Last, First"). */
const statementAuthor = async (
  oystehr: ReturnType<typeof createClinicalOystehrClient>,
  profile: string | undefined
): Promise<StatementAuthor> => {
  const practitionerId = profile?.startsWith('Practitioner/') ? profile.slice('Practitioner/'.length) : undefined;
  if (!practitionerId) return {};
  const practitioner = await oystehr.fhir.get<Practitioner>({ resourceType: 'Practitioner', id: practitionerId });
  return { practitionerId, name: getFullestAvailableName(practitioner, true) };
};
