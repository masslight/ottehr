import Oystehr from '@oystehr/sdk';
import {
  Address,
  Appointment,
  CodeableConcept,
  Communication,
  ContactPoint,
  Encounter,
  HumanName,
  Identifier,
  Location,
  Organization,
  Patient,
  Period,
  Person,
  Practitioner,
  Reference,
  RelatedPerson,
  Resource,
} from 'fhir/r4b';
import { formatZipcodeForDisplay, isValidErxPhoneNumber } from '../helpers/helpers';
import { RelatedPersonMaps } from '../types/api/messaging.types';
import {
  PROVIDER_NOTIFICATION_METHOD_URL,
  PROVIDER_NOTIFICATION_PREFERENCES_V2_URL,
  PROVIDER_NOTIFICATIONS_ENABLED_URL,
  PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL,
  PROVIDER_TASK_NOTIFICATIONS_ENABLED_URL,
  PROVIDER_TELEMED_NOTIFICATIONS_ENABLED_URL,
  ProviderNotificationMethod,
  ProviderNotificationSettings,
} from '../types/api/practitioner.types';
import {
  buildDefaultTaskCategoryPrefs,
  defaultNotificationRowPref,
  normalizeNotificationPreferencesV2,
  ProviderNotificationPreferencesV2,
} from '../types/api/provider-notifications';
import { ORG_TYPE_CODE_SYSTEM, PATIENT_INDIVIDUAL_PRONOUNS_URL } from '../types/constants';
import { PatientInfo } from '../types/data/telemed/appointments/create-appointment.types';
import { getCommunicationsAndSenders, getUniquePhonesNumbers } from './chat';
import {
  FHIR_EXTENSION,
  FHIR_IDENTIFIER_NPI,
  FHIR_IDENTIFIER_SYSTEM,
  FRIENDLY_PATIENT_ID_SYSTEM_BASE,
  PRIVATE_EXTENSION_BASE_URL,
} from './constants';
import { filterResources, getAllPractitionerCredentials, getCoding } from './helpers';
import { getIdFromReference } from './reference';

// Return true if a new user
export async function createUserResourcesForPatient(
  oystehr: Oystehr,
  patientID: string,
  phoneNumber: string
): Promise<{ relatedPerson: RelatedPerson; person: Person; newUser: boolean }> {
  console.log(`[UserCreate] Start for patient=${patientID} phone=${phoneNumber}`);

  const findPerson = async (): Promise<Person[]> =>
    (
      await oystehr.fhir.search<Person>({
        resourceType: 'Person',
        params: [{ name: 'telecom', value: phoneNumber }],
      })
    ).unbundle();

  const resolvePerson = async (): Promise<{ person: Person | undefined; newUser: boolean }> => {
    let personResults = await findPerson();

    if (personResults.length > 0) {
      const person = personResults[0];
      console.log(`[UserCreate] Found existing Person ${person.id}`);
      return { person, newUser: false };
    }
    try {
      console.log(`[UserCreate] Creating Person for phone=${phoneNumber}`);

      const person = (await oystehr.fhir.create({
        resourceType: 'Person',
        telecom: [{ system: 'phone', value: phoneNumber }],
      })) as Person;

      console.log(`[UserCreate] Created Person ${person.id}`);
      return { person, newUser: true };
    } catch (e) {
      console.log(`[UserCreate] Person create failed, retrying search`);

      personResults = await findPerson();

      if (personResults.length === 0) {
        throw e;
      }

      const person = personResults[0];
      console.log(`[UserCreate] Person resolved after race ${person.id}`);
      return { person, newUser: false };
    }
  };

  const findRelated = async (): Promise<RelatedPerson[]> =>
    (
      await oystehr.fhir.search<RelatedPerson>({
        resourceType: 'RelatedPerson',
        params: [
          { name: 'patient', value: `Patient/${patientID}` },
          { name: 'telecom', value: phoneNumber },
          { name: 'relationship', value: 'user-relatedperson' },
        ],
      })
    ).unbundle();

  const resolveRelatedPerson = async (): Promise<RelatedPerson | undefined> => {
    let relatedResults = await findRelated();

    if (relatedResults.length > 0) {
      const relatedPerson = relatedResults[0];
      console.log(`[UserCreate] Found existing RelatedPerson ${relatedPerson.id}`);
      return relatedPerson;
    }
    try {
      console.log(`[UserCreate] Creating RelatedPerson for patient=${patientID}`);

      const relatedPerson = (await oystehr.fhir.create({
        resourceType: 'RelatedPerson',
        patient: { reference: `Patient/${patientID}` },
        relationship: [
          {
            coding: [
              {
                system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`,
                code: 'user-relatedperson',
              },
            ],
          },
        ],
        telecom: [
          { system: 'phone', value: phoneNumber },
          { system: 'sms', value: phoneNumber },
        ],
      })) as RelatedPerson;

      console.log(`[UserCreate] Created RelatedPerson ${relatedPerson.id}`);
      return relatedPerson;
    } catch (e) {
      console.log(`[UserCreate] RelatedPerson create failed, retrying search`);

      relatedResults = await findRelated();

      if (relatedResults.length === 0) {
        throw e;
      }

      const relatedPerson = relatedResults[0];
      console.log(`[UserCreate] RelatedPerson resolved after race ${relatedPerson.id}`);
      return relatedPerson;
    }
  };

  const [personResult, relatedPersonResult] = await Promise.allSettled([resolvePerson(), resolveRelatedPerson()]);
  if (personResult.status === 'rejected') throw personResult.reason;
  if (relatedPersonResult.status === 'rejected') throw relatedPersonResult.reason;
  const { person: foundPerson, newUser } = personResult.value;
  const relatedPerson = relatedPersonResult.value;

  if (!foundPerson) {
    throw new Error('Failed to resolve Person');
  }

  let resolvedPerson: Person = foundPerson;

  if (!relatedPerson) {
    throw new Error('Failed to resolve RelatedPerson');
  }

  const linkReference = `RelatedPerson/${relatedPerson.id}`;

  let retries = 0;

  while (retries < 10) {
    const alreadyLinked = resolvedPerson.link?.some((l) => l.target?.reference === linkReference) ?? false;

    if (alreadyLinked) {
      console.log(`[UserCreate] Link already exists`);
      break;
    }

    try {
      console.log(`[UserCreate] Patching Person ${resolvedPerson.id} with link`);

      await oystehr.fhir.patch(
        {
          resourceType: 'Person',
          id: resolvedPerson.id!,
          operations: [
            {
              op: 'add',
              path: resolvedPerson.link ? '/link/-' : '/link',
              value: resolvedPerson.link
                ? { target: { reference: linkReference } }
                : [{ target: { reference: linkReference } }],
            },
          ],
        },
        { optimisticLockingVersionId: resolvedPerson.meta!.versionId }
      );

      console.log(`[UserCreate] Patch successful`);
      break;
    } catch (e) {
      retries++;
      console.log(`[UserCreate] Patch failed (attempt ${retries}), refreshing Person`);

      resolvedPerson = await oystehr.fhir.get<Person>({
        resourceType: 'Person',
        id: resolvedPerson.id!,
      });

      const nowLinked = resolvedPerson.link?.some((l) => l.target?.reference === linkReference) ?? false;

      if (nowLinked) {
        console.log(`[UserCreate] Link added by concurrent request`);
        break;
      }

      if (retries >= 10) {
        throw e;
      }
    }
  }

  console.log(`[UserCreate] Completed successfully`);

  return { relatedPerson, person: resolvedPerson, newUser };
}

export async function getRelatedPersonsForPhoneNumber(
  phoneNumber: string,
  oystehr: Oystehr
): Promise<RelatedPerson[] | undefined> {
  const resources = (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [
        {
          name: '_has:Person:relatedperson:telecom',
          value: phoneNumber,
        },
      ],
    })
  ).unbundle();
  return resources;
}

export type VerifiedPhoneResolution =
  | { status: 'verified'; phone: string }
  | { status: 'no-account' }
  | { status: 'ambiguous'; phones: string[] };

export function resolveVerifiedPhone(resources: (Patient | Person | RelatedPerson)[]): VerifiedPhoneResolution {
  const loginRelatedPersons = resources.filter(
    (res): res is RelatedPerson =>
      res.resourceType === 'RelatedPerson' &&
      getCoding(res.relationship, `${PRIVATE_EXTENSION_BASE_URL}/relationship`)?.code === 'user-relatedperson'
  );
  if (!loginRelatedPersons.length) return { status: 'no-account' };

  const loginRpRefs = new Set(loginRelatedPersons.map((rp) => `RelatedPerson/${rp.id}`));
  const loginPersons = resources.filter(
    (res): res is Person =>
      res.resourceType === 'Person' && (res.link ?? []).some((link) => loginRpRefs.has(link.target?.reference ?? ''))
  );
  const verifiedPhoneNumbers = Array.from(
    new Set(
      loginPersons.flatMap((person) =>
        (person.telecom ?? [])
          .filter((tc) => tc.system === 'phone' && tc.value && tc.period?.end == undefined)
          .map((tc) => tc.value as string)
      )
    )
  );
  if (verifiedPhoneNumbers.length === 1) return { status: 'verified', phone: verifiedPhoneNumbers[0] };
  if (verifiedPhoneNumbers.length > 1) return { status: 'ambiguous', phones: verifiedPhoneNumbers };
  return { status: 'no-account' };
}

export async function getPatientWithPhoneResolution(
  patientID: string,
  oystehr: Oystehr
): Promise<{ patient: Patient | undefined; phoneResolution: VerifiedPhoneResolution }> {
  const response = (
    await oystehr.fhir.search<Patient | Person | RelatedPerson>({
      resourceType: 'Patient',
      params: [
        {
          name: '_id',
          value: patientID,
        },
        {
          name: '_revinclude',
          value: 'RelatedPerson:patient',
        },
        {
          name: '_revinclude:iterate',
          value: 'Person:link:RelatedPerson',
        },
      ],
    })
  ).unbundle();
  const patient = response.find((res): res is Patient => res.resourceType === 'Patient');
  return { patient, phoneResolution: resolveVerifiedPhone(response) };
}

export async function getPatientResourceWithVerifiedPhoneNumber(
  patientID: string,
  oystehr: Oystehr
): Promise<{
  patient: Patient | undefined;
  verifiedPhoneNumber: string | undefined;
}> {
  const { patient, phoneResolution } = await getPatientWithPhoneResolution(patientID, oystehr);
  if (phoneResolution.status === 'ambiguous') {
    console.log(
      `getPatientResourceWithVerifiedPhoneNumber: patient ${patientID} has ${phoneResolution.phones.length} verified login phones; returning undefined so the caller resolves deliberately`
    );
  }
  return { patient, verifiedPhoneNumber: phoneResolution.status === 'verified' ? phoneResolution.phone : undefined };
}

export function getPatientFirstName(patient: Patient): string | undefined {
  return getFirstName(patient);
}

export function getPatientLastName(patient: Patient): string | undefined {
  return getLastName(patient);
}

export function getFirstName(
  individual: Patient | Practitioner | RelatedPerson | Person | undefined
): string | undefined {
  return individual?.name?.[0]?.given?.[0];
}

export function getMiddleName(
  individual: Patient | Practitioner | RelatedPerson | Person | undefined
): string | undefined {
  return individual?.name?.[0].given?.[1];
}

export function getLastName(
  individual: Patient | Practitioner | RelatedPerson | Person | undefined
): string | undefined {
  return individual?.name?.[0]?.family;
}

export const getMergedIntoPatientReference = (patient: Patient): string | undefined =>
  patient.active === false ? patient.link?.find((link) => link.type === 'replaced-by')?.other?.reference : undefined;

export function getNickname(individual: Patient | Practitioner | RelatedPerson | Person): string | undefined {
  return individual.name?.[1]?.given?.[0];
}

export function getNameSuffix(individual: Patient | Practitioner | RelatedPerson | Person): string | undefined {
  return individual.name?.[0]?.suffix?.[0];
}

export function getFullName(individual: Patient | Practitioner | RelatedPerson | Person): string {
  const firstName = getFirstName(individual);
  const middleName = getMiddleName(individual);
  const lastName = getLastName(individual);
  return `${firstName}${middleName ? ` ${middleName}` : ''} ${lastName}`;
}

/**
 * Output format: LastName, FirstName[, MiddleName][ (Nickname)]
 */
export function getFormattedPatientFullName(
  patient: Patient,
  options?: { skipMiddleName?: boolean; skipNickname?: boolean }
): string | undefined {
  const firstName = getFirstName(patient);
  const lastName = getLastName(patient);
  const middleName = getMiddleName(patient);
  const nickname = getNickname(patient);

  if (!firstName && !lastName) {
    return undefined;
  }

  let result: string;

  if (lastName && firstName) {
    result = `${lastName}, ${firstName}`;
  } else {
    result = firstName ?? lastName!;
  }

  if (!options?.skipMiddleName && middleName) {
    result += `, ${middleName}`;
  }

  if (!options?.skipNickname && nickname) {
    result += ` (${nickname})`;
  }

  return result;
}

export function getPatientInfoFullName(patient: PatientInfo): string {
  const { firstName, middleName, lastName } = patient;
  return `${firstName}${middleName ? ` ${middleName}` : ''} ${lastName}`;
}

export function getPatientChosenName(patient: PatientInfo, lowercaseP?: boolean): string {
  // cSpell:disable-next {p|P}atient
  return patient.chosenName ? patient.chosenName : patient.firstName ?? `${lowercaseP ? 'p' : 'P'}atient`;
}

export function getPatientInfoFullNameUsingChosen(patient: PatientInfo): string {
  const { middleName, lastName } = patient;
  return `${getPatientChosenName(patient)}${middleName ? ` ${middleName}` : ''} ${lastName}`;
}

export function sortFullNames(a: PatientInfo, b: PatientInfo): number {
  const compareNames = (a?: string, b?: string): number => {
    const trimmedA = a?.trim() || '';
    const trimmedB = b?.trim() || '';
    return trimmedA && trimmedB ? trimmedA.localeCompare(trimmedB) : 0;
  };

  return (
    compareNames(a.chosenName || a.firstName, b.chosenName || b.firstName) ||
    compareNames(a.middleName, b.middleName) ||
    compareNames(a.lastName, b.lastName)
  );
}

export const findPatientForAppointment = (appointment: Appointment, patients: Patient[]): Patient | undefined => {
  const { participant } = appointment;
  if (!participant) {
    return undefined;
  }
  return patients.find((pat) => {
    return participant.some((part) => {
      const { actor } = part;
      if (actor && actor.reference) {
        const [type, appPatientId] = actor.reference.split('/');
        if (type !== 'Patient') {
          return false;
        }
        // console.log('appPatientId', appPatientId);
        return appPatientId === pat.id;
      }
      return false;
    });
  });
};

export const findPatientForEncounter = (encounter: Encounter, patients: Patient[]): Patient | undefined => {
  const patientRef = encounter.participant?.find((part) => part.individual?.reference?.includes('Patient/'))?.individual
    ?.reference;
  const patientId = getIdFromReference(patientRef, 'Patient');
  if (patientId) return patients.find((patient) => patient.id === patientId);
  return undefined;
};

export function getPatientContactEmail(patient: Patient): string | undefined {
  const formUser = patient.extension?.find((ext) => ext.url === `${PRIVATE_EXTENSION_BASE_URL}/form-user`)?.valueString;
  if (formUser === 'Parent/Guardian') {
    return patient.contact
      ?.find(
        (contactTemp) =>
          contactTemp.relationship?.find(
            (relationshipTemp) =>
              relationshipTemp.coding?.find(
                (codingTemp) => codingTemp.system === `${PRIVATE_EXTENSION_BASE_URL}/relationship`
              )
          )
      )
      ?.telecom?.find((telecomTemp) => telecomTemp.system === 'email')?.value;
  } else {
    return patient.telecom?.find((telecomTemp) => telecomTemp.system === 'email')?.value;
  }
}

const hasNonEmptyName = (patient: Patient): boolean =>
  !!patient.name?.some((name) => (name.given?.[0]?.trim().length ?? 0) > 0 && (name.family?.trim().length ?? 0) > 0);

const hasNonEmptyBirthDate = (patient: Patient): boolean => !!patient.birthDate?.trim();

const hasNonEmptyGender = (patient: Patient): boolean => !!patient.gender?.trim();

const hasNonEmptyAddress = (patient: Patient): boolean =>
  !!patient.address?.some(
    (address) =>
      (address.line?.[0]?.trim().length ?? 0) > 0 &&
      (address.city?.trim().length ?? 0) > 0 &&
      (address.state?.trim().length ?? 0) > 0 &&
      (address.postalCode?.trim().length ?? 0) > 0
  );

const isReachableTelecom = (telecoms?: ContactPoint[]): boolean =>
  !!telecoms?.some(
    (telecom) => (telecom.system === 'phone' || telecom.system === 'email') && (telecom.value?.trim().length ?? 0) > 0
  );

const hasReachableGuardianContact = (patient: Patient): boolean =>
  !!patient.contact?.some((contact) => isReachableTelecom(contact.telecom));

const hasReachableContact = (patient: Patient): boolean =>
  isReachableTelecom(patient.telecom) || hasReachableGuardianContact(patient);

export const isPatientDemographicsComplete = (patient: Patient | undefined): boolean => {
  if (!patient) return false;

  return (
    hasNonEmptyName(patient) &&
    hasNonEmptyBirthDate(patient) &&
    hasNonEmptyGender(patient) &&
    hasReachableContact(patient) &&
    hasNonEmptyAddress(patient)
  );
};

export const getErxPatientDemographicErrors = (patient: Patient | undefined): string[] => {
  if (!patient) return ['patient'];

  const errors: string[] = [];
  const phone = patient.telecom?.find((telecom) => telecom.system === 'phone')?.value;

  if (!hasNonEmptyName(patient)) errors.push('name');
  if (!hasNonEmptyBirthDate(patient)) errors.push('birthDate');
  if (!hasNonEmptyGender(patient)) errors.push('gender');
  if (!isValidErxPhoneNumber(phone)) errors.push('phone');
  if (!hasNonEmptyAddress(patient)) errors.push('address');

  return errors;
};

type MightHaveTelecom = RelatedPerson | Patient | Person | Practitioner;
export const getSMSNumberForIndividual = (individual: MightHaveTelecom): string | undefined => {
  const { telecom } = individual;
  return (telecom ?? []).find((cp) => {
    // format starts with +1; this is some lazy but probably good enough validation
    return cp.system === 'sms' && cp.value?.startsWith('+');
  })?.value;
};

export const getPhoneNumberForIndividual = (individual: MightHaveTelecom): string | undefined => {
  const { telecom } = individual;
  return (telecom ?? []).find((cp) => {
    // format starts with +1; this is some lazy but probably good enough validation
    return cp.system === 'phone' && cp.value;
  })?.value;
};

export const getWorkPhoneNumberForIndividual = (individual: MightHaveTelecom): string | undefined => {
  const { telecom } = individual;
  return (telecom ?? []).find((cp) => {
    return cp.system === 'phone' && cp.use === 'work';
  })?.value;
};

export const getEmailForIndividual = (individual: MightHaveTelecom): string | undefined => {
  const { telecom } = individual;
  return (telecom ?? []).find((cp) => {
    return cp.system === 'email';
  })?.value;
};

export const getWorkEmailForIndividual = (individual: MightHaveTelecom): string | undefined => {
  const { telecom } = individual;
  return (telecom ?? []).find((cp) => {
    return cp.system === 'email' && cp.use === 'work';
  })?.value;
};

export const getAddressForIndividual = (individual: MightHaveTelecom): Address | undefined => {
  const { address } = individual;
  return (address ?? []).find((address) => {
    // format starts with +1; this is some lazy but probably good enough validation
    return !address.period?.end;
  });
};

export interface PatientContact {
  relationship?: CodeableConcept[];
  name?: HumanName;
  telecom?: ContactPoint[];
  address?: Address;
  gender?: 'male' | 'female' | 'other' | 'unknown';
  period?: Period;
  organization?: Reference;
}
export const getBillingContactFromPatient = (patient: Patient): PatientContact | undefined => {
  return patient?.contact?.find((pc) => {
    if (pc.period?.end !== undefined) {
      return false;
    }
    return (
      pc.relationship?.some((rel) => {
        return (
          rel.coding?.some((coded) => {
            return coded.code === 'BP' && coded.system === 'http://terminology.hl7.org/CodeSystem/v2-013';
          }) ?? false
        );
      }) ?? false
    );
  });
};

export function getSuffix(individual: Patient | Practitioner | RelatedPerson | Person): string | undefined {
  return individual.name?.[0]?.suffix?.[0];
}

export const getFullestAvailableName = (
  individual: Patient | Practitioner | RelatedPerson | Person,
  lastFirst?: boolean
): string | undefined => {
  const firstName = getFirstName(individual);
  const lastName = getLastName(individual);
  let license = undefined;
  if (individual.resourceType === 'Practitioner') {
    // we want to use the credentials here, not licenses/qualifications
    license = getAllPractitionerCredentials(individual).join(', ');
  }
  // const suffix = getSuffix(individual);
  if (firstName && lastName) {
    // return lastFirst
    //   ? `${lastName}${suffix ? ` ${suffix}` : ''}, ${firstName}`
    //   : `${firstName} ${lastName}${suffix ? ` ${suffix}` : ''}`;
    if (lastFirst) {
      return `${lastName}, ${firstName}`;
    }

    if (license) {
      return `${firstName} ${lastName}, ${license}`;
    }
    return `${firstName} ${lastName}`;
  } else if (firstName) {
    return firstName;
  } else if (lastName) {
    return lastName;
  }
  return undefined;
};

export const getWeightForPatient = (patient?: Patient): string | undefined => {
  if (!patient) return;
  return patient.extension?.find((ext) => {
    return ext.url.replace('http:', 'https:') === FHIR_EXTENSION.Patient.weight.url;
  })?.valueString;
};

export const getPatientAddress = (
  address?: Patient['address']
): {
  city?: string;
  country?: string;
  addressLine?: string;
  addressLine2?: string;
  postalCode?: string;
  state?: string;
  cityStateZIP?: string;
  zipStateCityLine?: string;
} => {
  const city = address?.[0]?.city;
  const country = address?.[0]?.city;
  const addressLine = address?.[0]?.line?.[0];
  const addressLine2 = address?.[0]?.line?.[1];
  const postalCode = address?.[0].postalCode ? formatZipcodeForDisplay(address?.[0].postalCode) : undefined;
  const state = address?.[0]?.state;

  const cityStateZIP = [city, state, postalCode].filter((value) => !!value).join(', ');
  const zipStateCityLine = [postalCode, state, city, addressLine].filter((value) => !!value).join(', ');

  return {
    city,
    country,
    addressLine,
    addressLine2,
    postalCode,
    state,
    cityStateZIP,
    zipStateCityLine,
  };
};

export const relatedPersonAndCommunicationMaps = async (
  oystehr: Oystehr,
  inputResources: Resource[]
): Promise<RelatedPersonMaps> => {
  const allRelatedPersons = filterResources(inputResources, 'RelatedPerson') as RelatedPerson[];
  const rpsPhoneNumbers = getUniquePhonesNumbers(allRelatedPersons);
  const rpsToPatientIdMap = mapRelatedPersonToPatientId(allRelatedPersons);
  const rpToIdMap = mapRelatedPersonToId(allRelatedPersons);
  const foundResources = await getCommunicationsAndSenders(oystehr, rpsPhoneNumbers);
  const foundRelatedPersons = filterResources(foundResources, 'RelatedPerson') as RelatedPerson[];
  Object.assign(rpToIdMap, mapRelatedPersonToId(foundRelatedPersons));
  rpsPhoneNumbers.concat(getUniquePhonesNumbers(foundRelatedPersons)); // do better here
  const rpsRefsToPhoneNumberMap = mapRelatedPersonsRefsToPhoneNumber(foundRelatedPersons);

  const foundCommunications = filterResources(foundResources, 'Communication') as Communication[];
  const commsToRpRefMap = mapCommunicationsToRelatedPersonRef(foundCommunications, rpToIdMap, rpsRefsToPhoneNumberMap);

  return {
    rpsToPatientIdMap,
    commsToRpRefMap,
  };
};

function mapRelatedPersonToPatientId(allRps: RelatedPerson[]): Record<string, RelatedPerson[]> {
  const rpsToPatientIdMap: Record<string, RelatedPerson[]> = {};

  allRps.forEach((rp) => {
    const patientId = getIdFromReference(rp.patient.reference, 'Patient');
    if (patientId) {
      if (rpsToPatientIdMap[patientId]) rpsToPatientIdMap[patientId].push(rp);
      else rpsToPatientIdMap[patientId] = [rp];
    }
  });

  return rpsToPatientIdMap;
}

function mapRelatedPersonToId(allRps: RelatedPerson[]): Record<string, RelatedPerson> {
  const rpToIdMap: Record<string, RelatedPerson> = {};

  allRps.forEach((rp) => {
    rpToIdMap['RelatedPerson/' + rp.id] = rp;
  });

  return rpToIdMap;
}

function mapRelatedPersonsRefsToPhoneNumber(allRps: RelatedPerson[]): Record<string, string[]> {
  const relatedPersonRefToPhoneNumber: Record<string, string[]> = {};

  allRps.forEach((rp) => {
    const rpRef = `RelatedPerson/${rp.id}`;
    const pn = getSMSNumberForIndividual(rp as RelatedPerson);
    if (pn) {
      if (relatedPersonRefToPhoneNumber[pn]) relatedPersonRefToPhoneNumber[pn].push(rpRef);
      else relatedPersonRefToPhoneNumber[pn] = [rpRef];
    }
  });
  return relatedPersonRefToPhoneNumber;
}

function mapCommunicationsToRelatedPersonRef(
  allCommunications: Communication[],
  rpToIdMap: Record<string, RelatedPerson>,
  rpsRefsToPhoneNumberMap: Record<string, string[]>
): Record<string, Communication[]> {
  const commsToRpRefMap: Record<string, Communication[]> = {};

  allCommunications.forEach((comm) => {
    const communication = comm as Communication;
    const rpRef = communication.sender?.reference;
    if (rpRef) {
      const senderResource = rpToIdMap[rpRef];
      if (senderResource) {
        const smsNumber = getSMSNumberForIndividual(senderResource);
        if (smsNumber) {
          const allRPsWithThisNumber = rpsRefsToPhoneNumberMap[smsNumber];
          allRPsWithThisNumber.forEach((rpRef) => {
            if (commsToRpRefMap[rpRef]) commsToRpRefMap[rpRef].push(communication);
            else commsToRpRefMap[rpRef] = [communication];
          });
        }
      }
    }
  });

  return commsToRpRefMap;
}

export const getProviderNotificationSettingsForPractitioner = (
  practitioner?: Practitioner
): ProviderNotificationSettings | undefined => {
  if (!practitioner) return undefined;
  const notifyExtension = practitioner?.extension?.find(
    (extension) => extension.url === PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL
  );
  const notificationValue = notifyExtension?.extension?.find(
    (extension) => extension.url === PROVIDER_NOTIFICATION_METHOD_URL
  )?.valueString as ProviderNotificationMethod;

  /** @deprecated */
  const notificationsEnabled =
    notifyExtension?.extension?.find((extension) => extension.url === PROVIDER_NOTIFICATIONS_ENABLED_URL)
      ?.valueBoolean === true;
  const taskNotificationsExtension = notifyExtension?.extension?.find(
    (extension) => extension.url === PROVIDER_TASK_NOTIFICATIONS_ENABLED_URL
  );
  const telemedNotificationsExtension = notifyExtension?.extension?.find(
    (extension) => extension.url === PROVIDER_TELEMED_NOTIFICATIONS_ENABLED_URL
  );
  const taskNotificationsEnabled =
    taskNotificationsExtension !== undefined ? taskNotificationsExtension.valueBoolean === true : notificationsEnabled;
  const telemedNotificationsEnabled =
    telemedNotificationsExtension !== undefined
      ? telemedNotificationsExtension.valueBoolean === true
      : notificationsEnabled;

  const phoneNumber = getSMSNumberForIndividual(practitioner);

  return {
    method: notificationValue,
    taskNotificationsEnabled,
    telemedNotificationsEnabled,
    phoneNumber,
  };
};

/**
 * Reads the per-notification-type preferences from the Practitioner. Prefers the V2 JSON blob
 * stored in a child of `PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL`; if absent (un-migrated staff),
 * derives a sensible default from the legacy flat settings so existing behavior is preserved.
 */
export const getProviderNotificationPreferencesV2 = (
  practitioner?: Practitioner
): ProviderNotificationPreferencesV2 | undefined => {
  if (!practitioner) return undefined;
  const settingsExtension = practitioner.extension?.find(
    (extension) => extension.url === PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL
  );
  const v2Raw = settingsExtension?.extension?.find(
    (extension) => extension.url === PROVIDER_NOTIFICATION_PREFERENCES_V2_URL
  )?.valueString;

  const legacy = getProviderNotificationSettingsForPractitioner(practitioner);
  const fallbackMethod = legacy?.method ?? ProviderNotificationMethod['phone and computer'];

  if (v2Raw) {
    try {
      return normalizeNotificationPreferencesV2(
        JSON.parse(v2Raw) as Partial<ProviderNotificationPreferencesV2>,
        fallbackMethod
      );
    } catch (error) {
      console.error('Failed to parse provider notification preferences v2', error);
    }
  }

  if (!legacy) return undefined;
  return {
    version: 2,
    virtualVisitScheduled: defaultNotificationRowPref(legacy.telemedNotificationsEnabled, fallbackMethod),
    waitingRoom: defaultNotificationRowPref(legacy.telemedNotificationsEnabled, fallbackMethod),
    taskCategories: buildDefaultTaskCategoryPrefs(legacy.taskNotificationsEnabled, fallbackMethod),
  };
};

/**
 * Whether the practitioner has an EXPLICIT V2 preferences blob (i.e. they've saved the new settings page),
 * as opposed to the derived-from-legacy fallback. The category engine acts only on explicit-V2 staff;
 * un-migrated staff stay on the legacy assignment path to avoid mass-notifying everyone about every task.
 */
export const hasExplicitProviderNotificationPreferencesV2 = (practitioner?: Practitioner): boolean => {
  return (
    practitioner?.extension
      ?.find((extension) => extension.url === PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL)
      ?.extension?.some((extension) => extension.url === PROVIDER_NOTIFICATION_PREFERENCES_V2_URL) === true
  );
};

export const checkEncounterHasPractitioner = (encounter: Encounter, practitioner: Practitioner): boolean => {
  return (
    encounter.participant?.find((item) => item.individual?.reference === 'Practitioner/' + practitioner?.id) != null
  );
};

export const getNPIIdentifier = (resource: Practitioner | Location | Organization): Identifier | undefined => {
  return resource.identifier?.find((existIdentifier) => existIdentifier.system === FHIR_IDENTIFIER_NPI);
};

export const getPatientFormUser = (patient: Patient | undefined): 'Parent' | 'Self' | undefined => {
  const formUser = patient?.extension?.find((ext) => {
    return ext.url === 'https://fhir.zapehr.com/r4/StructureDefinitions/form-user';
  })?.valueString;

  return formUser === 'Parent/Guardian' ? 'Parent' : 'Self';
};

interface GetContactOptions {
  hasEmail?: boolean | undefined;
}

export const getParentContactForPatient = (
  patient: Patient | undefined,
  options: GetContactOptions | undefined
): PatientContact | undefined => {
  const checkEmail = options?.hasEmail ?? false;
  return patient?.contact?.find((contact) => {
    const isParent = contact.relationship?.some((rel) => {
      return rel.coding?.some((coded) => {
        return (
          coded.code === 'Parent/Guardian' &&
          coded.system === 'https://fhir.zapehr.com/r4/StructureDefinitions/relationship'
        );
      });
    });
    if (isParent && checkEmail) {
      return contact.telecom?.some((obj) => {
        return obj?.system === 'email';
      });
    } else {
      return isParent;
    }
  });
};

export const getContactEmailForPatientAccount = (patient: Patient | undefined): string | undefined => {
  const formUser = getPatientFormUser(patient);

  if (!formUser) {
    return undefined;
  }
  if (formUser === 'Parent') {
    const parentContact = getParentContactForPatient(patient, { hasEmail: true });
    return parentContact?.telecom?.find((obj) => obj?.system === 'email')?.value;
  } else {
    return patient?.telecom?.find((tc) => tc.system === 'email')?.value;
  }
};

export const getPronounsFromExtension = (patient: Patient): string => {
  const pronounsExtension = patient.extension?.find(
    (ext: { url: string }) => ext.url === PATIENT_INDIVIDUAL_PRONOUNS_URL
  );
  if (!pronounsExtension?.valueCodeableConcept?.coding?.[0]) return '';
  return pronounsExtension.valueCodeableConcept.coding[0].display || '';
};

export const getPreferredPharmacyFromPatient = (patient: Patient): Organization | undefined => {
  return patient?.contained?.find((res) => {
    return (
      res.resourceType === 'Organization' &&
      res.type?.some((type) => {
        return type.coding?.some((coding) => {
          return coding.code === 'pharmacy' && coding.system === ORG_TYPE_CODE_SYSTEM;
        });
      })
    );
  }) as Organization | undefined;
};

export const makeSSNIdentifier = (ssn: string): Identifier => {
  return {
    system: 'http://hl7.org/fhir/sid/us-ssn',
    type: {
      coding: [
        {
          system: FHIR_IDENTIFIER_SYSTEM,
          code: 'SS',
        },
      ],
    },
    value: ssn,
  };
};

export const mapGenderToLabel: { [name in Exclude<Patient['gender'], undefined>]: string } = {
  male: 'Male',
  female: 'Female',
  other: 'Intersex',
  unknown: 'Unknown',
};

export const getPatientFriendlyId = (patient: Patient): string => {
  return patient.identifier?.find((ident) => ident.system?.startsWith(FRIENDLY_PATIENT_ID_SYSTEM_BASE))?.value ?? '';
};
