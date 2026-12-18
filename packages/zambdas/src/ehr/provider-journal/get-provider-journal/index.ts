import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, DiagnosticReport, Encounter, Patient, RelatedPerson, Task } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { chunkThings } from 'utils/lib/fhir/chat';
import { deduplicateUnbundledResources } from 'utils/lib/fhir/deduplicateUnbundledResources';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { GetProviderJournalInputSchema, JournalKind } from 'utils/lib/types/api/provider-journal.types';
import { ALL_EHR_STAFF_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { isValidUUID } from 'utils/lib/validation/helper';
import {
  checkOrCreateM2MClientToken,
  getPractitionerRoles,
  getUserToken,
  requireUserWithRole,
} from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { lambdaResponse } from '../../../shared/lambda';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';
import { buildJournal, JOURNAL_WINDOW_DAYS, pastWeekStart, resolveTaskPatientId } from './helpers';

const ZAMBDA_NAME = 'get-provider-journal';
const IDS_PER_SEARCH = 50;

let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { practitionerId, timezone, secrets } = validateWithSchema(GetProviderJournalInputSchema, input);
  const now = DateTime.now().setZone(timezone);
  if (!now.isValid) throw INVALID_INPUT_ERROR(`"timezone" is invalid: ${now.invalidExplanation ?? ''}`);

  // The target's role lookup runs alongside the caller's check, to save the wait, but is read only once the caller
  // passes: a caller who isn't staff always gets "not authorized", never a hint about the target's roles.
  const kindLookup = (async () => {
    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
    const oystehr = createClinicalOystehrClient(m2mToken, secrets);
    return { oystehr, kind: await getJournalKind(oystehr, practitionerId) };
  })();
  // A failed lookup is reported by the await below, or not at all when the caller check fails first.
  kindLookup.catch(() => undefined);
  // Anyone who can open charts can open a journal; what they can do on it keeps each action's own rules.
  await requireUserWithRole(getUserToken(input), secrets, ALL_EHR_STAFF_ROLES);
  const { oystehr, kind } = await kindLookup;

  const windowStart = now.minus({ days: JOURNAL_WINDOW_DAYS }).startOf('day').toUTC().toISO()!;
  const pastStart = pastWeekStart(now).toUTC().toISO()!;
  const windowEnd = now.endOf('day').toUTC().toISO()!;

  const visitIncludes = [
    { name: '_include', value: 'Encounter:appointment' },
    { name: '_include', value: 'Encounter:subject' },
    { name: '_revinclude:iterate', value: 'RelatedPerson:patient' },
  ];
  const searchVisits = (
    params: { name: string; value: string }[],
    includes = visitIncludes
  ): Promise<VisitResource[]> =>
    getAllFhirSearchPages<VisitResource>(
      {
        resourceType: 'Encounter',
        params: [{ name: 'participant', value: `Practitioner/${practitionerId}` }, ...params, ...includes],
      },
      oystehr
    );

  const [weekVisitResources, inProgressVisitResources, [ownedTaskResources, visitTaskResources]] = await Promise.all([
    // Today and the past week: Coming Up, Today and Past show these visits.
    searchVisits([
      { name: 'appointment.date', value: `ge${pastStart}` },
      { name: 'appointment.date', value: `le${windowEnd}` },
    ]),
    // Unfinished visits of any age: their notes still need signing (Incomplete Encounters report). An unsigned
    // follow-up note is one of them, and brings the visit it belongs to.
    kind === 'provider'
      ? searchVisits(
          [{ name: 'status', value: 'in-progress' }],
          [...visitIncludes, { name: '_include', value: 'Encounter:part-of' }]
        )
      : [],
    searchTasks(oystehr, practitionerId, kind),
  ]);

  const tasks = [...ownedTaskResources, ...visitTaskResources].filter((r): r is Task => r.resourceType === 'Task');
  const taskEncounters = ownedTaskResources.filter((r): r is Encounter => r.resourceType === 'Encounter');
  const diagnosticReports = ownedTaskResources.filter(
    (r): r is DiagnosticReport => r.resourceType === 'DiagnosticReport'
  );
  const taskEncounterPool = [
    ...taskEncounters,
    ...visitTaskResources.filter((r): r is Encounter => r.resourceType === 'Encounter'),
  ];
  const taskPatientIds = [
    ...new Set(
      tasks
        .map((task) => {
          const encounterId = getIdFromReference(task.encounter?.reference, 'Encounter');
          const encounter = taskEncounterPool.find((e) => e.id === encounterId);
          return resolveTaskPatientId(task, encounter, diagnosticReports);
        })
        .filter((patientId): patientId is string => Boolean(patientId))
    ),
  ];
  // Patients of tasks that are not on one of the past week's or unfinished visits.
  const knownPatientIds = new Set(
    [...weekVisitResources, ...inProgressVisitResources]
      .filter((r): r is Patient => r.resourceType === 'Patient')
      .map((patient) => patient.id!)
  );
  const missingPatientIds = taskPatientIds.filter((patientId) => !knownPatientIds.has(patientId));

  const todoPatientIds = [
    ...new Set([
      ...taskPatientIds,
      ...inProgressVisitResources
        .filter((r): r is Patient => r.resourceType === 'Patient')
        .map((patient) => patient.id!),
    ]),
  ].filter(isValidUUID);

  const [olderVisitResources, extraPatientResources] = await Promise.all([
    // Older visits matter only on rows with a to-do: they keep the row in Recent and give its "Seen" and chart links.
    // To-dos are tasks and notes to sign, and every note to sign is on an unfinished visit above.
    Promise.all(
      chunkThings(todoPatientIds, IDS_PER_SEARCH).map((chunk) =>
        searchVisits(
          [
            { name: 'subject', value: chunk.map((id) => `Patient/${id}`).join(',') },
            { name: 'appointment.date', value: `ge${windowStart}` },
            { name: 'appointment.date', value: `lt${pastStart}` },
          ],
          [{ name: '_include', value: 'Encounter:appointment' }]
        )
      )
    ),
    missingPatientIds.length
      ? getAllFhirSearchPages<Patient | RelatedPerson>(
          {
            resourceType: 'Patient',
            params: [
              { name: '_id', value: missingPatientIds.join(',') },
              { name: '_revinclude', value: 'RelatedPerson:patient' },
            ],
          },
          oystehr
        )
      : [],
  ]);

  const visitResources = deduplicateUnbundledResources([
    ...weekVisitResources,
    ...inProgressVisitResources,
    ...olderVisitResources.flat(),
  ]);
  const encounters = visitResources.filter((r): r is Encounter => r.resourceType === 'Encounter');
  // The visits of those tasks join this journal's visits (buildJournal keeps the ones in this person's role).
  const allEncounters = deduplicateUnbundledResources([
    ...encounters,
    ...visitTaskResources.filter((r): r is Encounter => r.resourceType === 'Encounter'),
  ]);
  const appointments = [...visitResources, ...ownedTaskResources, ...visitTaskResources].filter(
    (r): r is Appointment => r.resourceType === 'Appointment'
  );

  const everything = [...visitResources, ...extraPatientResources];

  const journal = buildJournal({
    kind,
    practitionerId,
    now,
    encounters: allEncounters,
    appointments,
    patients: everything.filter((r): r is Patient => r.resourceType === 'Patient'),
    relatedPersons: everything.filter((r): r is RelatedPerson => r.resourceType === 'RelatedPerson'),
    tasks,
    taskEncounters,
    diagnosticReports,
  });
  return lambdaResponse(200, journal);
});

/** Open board tasks owned by this person, and on a provider journal those on any of their visits. */
const searchTasks = (
  oystehr: Oystehr,
  practitionerId: string,
  kind: JournalKind
): Promise<[(Task | Encounter | Appointment | Patient | DiagnosticReport)[], (Task | Encounter | Appointment)[]]> =>
  Promise.all([
    getAllFhirSearchPages<Task | Encounter | Appointment | Patient | DiagnosticReport>(
      {
        resourceType: 'Task',
        params: [
          { name: 'owner', value: `Practitioner/${practitionerId}` },
          { name: 'status', value: 'ready,in-progress' },
          { name: '_tag', value: 'task' },
          { name: '_include', value: 'Task:encounter' },
          { name: '_include:iterate', value: 'Encounter:appointment' },
          { name: '_include', value: 'Task:based-on' },
        ],
      },
      oystehr
    ),
    // Open tasks on any of this provider's visits, however old: results and tasks stay until done.
    kind === 'provider'
      ? getAllFhirSearchPages<Task | Encounter | Appointment>(
          {
            resourceType: 'Task',
            params: [
              { name: 'encounter.participant', value: `Practitioner/${practitionerId}` },
              { name: 'status', value: 'ready,in-progress' },
              { name: '_tag', value: 'task' },
              { name: '_include', value: 'Task:encounter' },
              { name: '_include:iterate', value: 'Encounter:appointment' },
            ],
          },
          oystehr
        )
      : ([] as (Task | Encounter | Appointment)[]),
  ]);

type VisitResource = Encounter | Appointment | Patient | RelatedPerson;

/** Journals exist for Providers (attender) and Clinicians (admitter); the picker's choice is checked here. */
async function getJournalKind(oystehr: Oystehr, practitionerId: string): Promise<JournalKind> {
  const roles = await getPractitionerRoles(oystehr, practitionerId);
  if (roles?.includes(RoleType.Provider)) return 'provider';
  if (roles?.includes(RoleType.Clinician)) return 'clinician';
  throw INVALID_INPUT_ERROR('Journals exist only for users with the Provider or Clinician role');
}
