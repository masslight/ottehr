import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter, Patient, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { GetProviderJournalInputSchema, JournalKind } from 'utils/lib/types/api/provider-journal.types';
import { ALL_EHR_STAFF_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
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
import { buildJournal, pastWeekStart } from './helpers';

const ZAMBDA_NAME = 'get-provider-journal';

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

  const pastStart = pastWeekStart(now).toUTC().toISO()!;
  const windowEnd = now.endOf('day').toUTC().toISO()!;

  const visitIncludes = [
    { name: '_include', value: 'Encounter:appointment' },
    { name: '_include', value: 'Encounter:subject' },
    { name: '_revinclude:iterate', value: 'RelatedPerson:patient' },
  ];
  const searchVisits = (params: { name: string; value: string }[]): Promise<VisitResource[]> =>
    getAllFhirSearchPages<VisitResource>(
      {
        resourceType: 'Encounter',
        params: [{ name: 'participant', value: `Practitioner/${practitionerId}` }, ...params, ...visitIncludes],
      },
      oystehr
    );

  // Today and the past week: Coming Up, Today and Past show these visits.
  const visitResources = await searchVisits([
    { name: 'appointment.date', value: `ge${pastStart}` },
    { name: 'appointment.date', value: `le${windowEnd}` },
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
