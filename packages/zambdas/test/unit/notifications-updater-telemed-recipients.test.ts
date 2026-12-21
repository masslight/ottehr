import Oystehr, { BatchInput, FhirResource, FhirSearchParams } from '@oystehr/sdk';
import type { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Communication, Encounter, Location, Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { PUBLIC_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import {
  AppointmentProviderNotificationTypes,
  PROVIDER_NOTIFICATION_PREFERENCES_V2_URL,
  PROVIDER_NOTIFICATION_TYPE_SYSTEM,
  PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL,
  ProviderNotificationMethod,
} from 'utils/lib/types/api/practitioner.types';
import { normalizeNotificationPreferencesV2 } from 'utils/lib/types/api/provider-notifications';
import { RoleType } from 'utils/lib/types/api/user.types';
import { TELEMED_VIDEO_ROOM_CODE } from 'utils/lib/types/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';
import { getEmployees, getRoleMembers, getRoles } from '../../src/shared/users.helper';

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-m2m-token') };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, createClinicalOystehrClient: vi.fn(() => oystehr) };
});

vi.mock('../../src/shared/sentry', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn };
});

vi.mock('../../src/shared/users.helper', () => ({
  getEmployees: vi.fn(),
  getRoles: vi.fn(),
  getRoleMembers: vi.fn(),
}));

const practitioners = new Map<string, Practitioner>();
const created: Communication[] = [];

const location: Location = { resourceType: 'Location', id: 'location-1', address: { state: 'NY' } };

const appointment: Appointment = {
  resourceType: 'Appointment',
  id: 'appointment-1',
  status: 'arrived',
  start: DateTime.utc().plus({ minutes: 10 }).toISO()!,
  participant: [{ status: 'accepted' }],
};

const encounter: Encounter = {
  resourceType: 'Encounter',
  id: 'encounter-1',
  status: 'arrived',
  class: { code: 'VR' },
  appointment: [{ reference: `Appointment/${appointment.id}` }],
  location: [{ location: { reference: `Location/${location.id}` } }],
  extension: [
    {
      url: `${PUBLIC_EXTENSION_BASE_URL}/encounter-virtual-service-pre-release`,
      extension: [{ url: 'channelType', valueCoding: { code: TELEMED_VIDEO_ROOM_CODE } }],
    },
  ],
};

const bundle = (resources: FhirResource[]): object => ({
  total: resources.length,
  entry: resources.map((resource) => ({ resource })),
  unbundle: () => resources,
});

const oystehr = {
  fhir: {
    search: vi.fn(async ({ resourceType }: FhirSearchParams<FhirResource>) => {
      if (resourceType === 'Practitioner') return bundle([...practitioners.values()]);
      if (resourceType === 'Appointment') return bundle([appointment, encounter, location]);
      return bundle([]);
    }),
    transaction: vi.fn(async ({ requests }: BatchInput<Communication>) => {
      for (const request of requests) {
        if (request.method === 'POST' && 'resource' in request && request.resource.resourceType === 'Communication') {
          created.push(request.resource);
        }
      }
      return {};
    }),
  },
  transactionalSMS: { send: vi.fn() },
} as unknown as Oystehr;

const { index: notificationsUpdater } = (await import('../../src/cron/notifications-updater')) as unknown as {
  index: (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
};

const subscribedToTelemed = (id: string): Practitioner => {
  const prefs = normalizeNotificationPreferencesV2({});
  prefs.waitingRoom = { ...prefs.waitingRoom, enabled: true, method: ProviderNotificationMethod.computer };
  prefs.virtualVisitScheduled = {
    ...prefs.virtualVisitScheduled,
    enabled: true,
    method: ProviderNotificationMethod.computer,
  };
  return {
    resourceType: 'Practitioner',
    id,
    extension: [
      {
        url: PROVIDER_NOTIFICATIONS_SETTINGS_EXTENSION_URL,
        extension: [{ url: PROVIDER_NOTIFICATION_PREFERENCES_V2_URL, valueString: JSON.stringify(prefs) }],
      },
    ],
  };
};

const withoutSettings = (id: string): Practitioner => ({ resourceType: 'Practitioner', id });

const recipientsOf = (type: AppointmentProviderNotificationTypes): string[] =>
  created
    .filter(
      (communication) =>
        communication.category?.some(
          (concept) =>
            concept.coding?.some(
              (coding) => coding.system === PROVIDER_NOTIFICATION_TYPE_SYSTEM && coding.code === type
            )
        )
    )
    .map((communication) => communication.recipient?.[0]?.reference ?? '')
    .sort();

describe('notifications-updater: telemed recipients', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    practitioners.clear();
    created.length = 0;
    appointment.status = 'arrived';

    const staff = [
      subscribedToTelemed('provider'),
      subscribedToTelemed('front-desk'),
      subscribedToTelemed('deactivated'),
      withoutSettings('unsubscribed'),
    ];
    staff.forEach((practitioner) => practitioners.set(practitioner.id!, practitioner));
    vi.mocked(getEmployees).mockResolvedValue(
      staff.map((practitioner) => ({
        id: `user-${practitioner.id}`,
        profile: `Practitioner/${practitioner.id}`,
      })) as never
    );
    vi.mocked(getRoles).mockResolvedValue([
      { id: 'inactive-role', name: RoleType.Inactive },
      { id: 'provider-role', name: RoleType.Provider },
      { id: 'staff-role', name: RoleType.Staff },
    ] as never);
    vi.mocked(getRoleMembers).mockImplementation(async (roleId: string) => {
      if (roleId === 'inactive-role') return [{ id: 'user-deactivated' }] as never;
      if (roleId === 'provider-role') return [{ id: 'user-provider' }] as never;
      return [{ id: 'user-front-desk' }, { id: 'user-unsubscribed' }] as never;
    });
  });

  it.each([
    ['arrived', AppointmentProviderNotificationTypes.patient_waiting],
    ['booked', AppointmentProviderNotificationTypes.virtual_visit_scheduled],
  ] as const)(
    'notifies every active subscribed staff member, whatever their role, when the visit is %s',
    async (status, type) => {
      appointment.status = status;

      await notificationsUpdater({ headers: {}, body: '{}', secrets: {} } as ZambdaInput);

      expect(recipientsOf(type)).toEqual(['Practitioner/front-desk', 'Practitioner/provider']);
    }
  );
});
