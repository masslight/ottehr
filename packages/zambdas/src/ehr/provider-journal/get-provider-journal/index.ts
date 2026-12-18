import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter, Patient, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { chunkThings } from 'utils/lib/fhir/chat';
import { deduplicateUnbundledResources } from 'utils/lib/fhir/deduplicateUnbundledResources';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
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
import { buildJournal, JOURNAL_WINDOW_DAYS, pastWeekStart } from './helpers';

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

  const [weekVisitResources, inProgressVisitResources] = await Promise.all([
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
  ]);

  const todoPatientIds = [
    ...new Set(
      inProgressVisitResources.filter((r): r is Patient => r.resourceType === 'Patient').map((patient) => patient.id!)
    ),
  ].filter(isValidUUID);

  // Older visits matter only on rows with a to-do: they keep the row in Recent and give its "Seen" and chart links.
  // To-dos are tasks and notes to sign, and every note to sign is on an unfinished visit above.
  const olderVisitResources = await Promise.all(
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
  );

  const visitResources = deduplicateUnbundledResources([
    ...weekVisitResources,
    ...inProgressVisitResources,
    ...olderVisitResources.flat(),
  ]);
  const encounters = visitResources.filter((r): r is Encounter => r.resourceType === 'Encounter');
  const appointments = visitResources.filter((r): r is Appointment => r.resourceType === 'Appointment');

  const journal = buildJournal({
    kind,
    practitionerId,
    now,
    encounters,
    appointments,
    patients: visitResources.filter((r): r is Patient => r.resourceType === 'Patient'),
    relatedPersons: visitResources.filter((r): r is RelatedPerson => r.resourceType === 'RelatedPerson'),
  });
  return lambdaResponse(200, journal);
});

type VisitResource = Encounter | Appointment | Patient | RelatedPerson;

/** Journals exist for Providers (attender) and Clinicians (admitter); the picker's choice is checked here. */
async function getJournalKind(oystehr: Oystehr, practitionerId: string): Promise<JournalKind> {
  const roles = await getPractitionerRoles(oystehr, practitionerId);
  if (roles?.includes(RoleType.Provider)) return 'provider';
  if (roles?.includes(RoleType.Clinician)) return 'clinician';
  throw INVALID_INPUT_ERROR('Journals exist only for users with the Provider or Clinician role');
}
