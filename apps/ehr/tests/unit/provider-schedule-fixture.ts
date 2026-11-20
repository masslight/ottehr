import {
  GetProviderScheduleViewResponse,
  ProviderScheduleItem,
  ProviderScheduleVisit,
} from 'utils/lib/types/api/schedules/provider-schedule';

/** Made-up Schedule page data for Thu, Nov 19 2026 at two offices (America/Chicago, CST = -06:00). */
export const FIXTURE_DATE = '2026-11-19';
export const BLUE_SPRINGS = '11111111-1111-4111-8111-111111111111';
export const LEES_SUMMIT = '22222222-2222-4222-8222-222222222222';
export const LIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const NAIR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ORTEGA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const WHITAKER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const SICK_SERVICE = { id: 'svc-sick', name: 'Sick visit', abbreviation: 'SV' };
export const WELL_SERVICE = { id: 'svc-well', name: 'Well visit', abbreviation: 'WV' };

const at = (time: string): string => `${FIXTURE_DATE}T${time}:00-06:00`;

export const visit = (
  id: string,
  patientName: string,
  time: string,
  lengthMinutes: number,
  extra: Partial<ProviderScheduleVisit> = {}
): ProviderScheduleVisit => ({
  appointmentId: id,
  patientId: `patient-${id}`,
  patientName,
  start: at(time),
  lengthMinutes,
  status: 'pending',
  serviceCategoryCode: 'sick-visit',
  serviceAbbreviation: 'SV',
  ...extra,
});

const normalWeek = (ranges: { start: string; end: string }[]): ProviderScheduleItem['normalWeek'] => ({
  monday: ranges,
  tuesday: ranges,
  wednesday: ranges,
  thursday: ranges,
  friday: ranges,
  saturday: [],
  sunday: [],
});

const schedule = (
  scheduleId: string,
  locationId: string,
  ranges: { start: string; end: string }[],
  extra: Partial<ProviderScheduleItem> = {},
  dayExtra: Partial<ProviderScheduleItem['days'][number]> = {}
): ProviderScheduleItem => ({
  scheduleId,
  practitionerRoleId: `role-${scheduleId}`,
  locationId,
  locationName: locationId === BLUE_SPRINGS ? 'Blue Springs' : "Lee's Summit",
  allServices: true,
  services: [],
  timezone: 'America/Chicago',
  normalWeek: normalWeek(ranges),
  days: [{ date: FIXTURE_DATE, ranges, changed: false, visits: [], ...dayExtra }],
  ...extra,
});

export const LIN_HOURS = [
  { start: '08:30', end: '12:00' },
  { start: '13:50', end: '16:30' },
];

export const fixtureResponse = (): GetProviderScheduleViewResponse => ({
  providers: [
    {
      practitionerId: LIN,
      name: 'Avery Lin',
      schedules: [
        schedule(
          '11111111-0000-4000-8000-000000000001',
          BLUE_SPRINGS,
          LIN_HOURS,
          {},
          {
            visits: [
              visit('v1', 'Noah Diaz', '09:40', 10, { reasonForVisit: 'Ear pain', status: 'arrived' }),
              visit('v2', 'Leo Park', '09:40', 10, { reasonForVisit: 'Cough' }),
              visit('v3', 'Mia Chen', '10:00', 20, { reasonForVisit: 'Fever' }),
            ],
          }
        ),
      ],
    },
    {
      practitionerId: NAIR,
      name: 'Priya Nair',
      schedules: [
        schedule('11111111-0000-4000-8000-000000000002', BLUE_SPRINGS, [{ start: '08:00', end: '12:00' }], {
          displayName: 'Sick + follow-up',
          allServices: false,
          services: [SICK_SERVICE],
        }),
        schedule(
          '11111111-0000-4000-8000-000000000003',
          BLUE_SPRINGS,
          [
            { start: '08:00', end: '12:00' },
            { start: '13:00', end: '17:00' },
          ],
          { displayName: 'Well', allServices: false, services: [WELL_SERVICE] }
        ),
      ],
    },
    {
      practitionerId: ORTEGA,
      name: 'Marcus Ortega',
      schedules: [
        schedule(
          '11111111-0000-4000-8000-000000000004',
          BLUE_SPRINGS,
          [{ start: '08:30', end: '12:00' }],
          {},
          { changed: true }
        ),
        schedule('11111111-0000-4000-8000-000000000005', LEES_SUMMIT, [{ start: '13:00', end: '17:00' }]),
      ],
    },
    {
      practitionerId: WHITAKER,
      name: 'Sam Whitaker',
      schedules: [schedule('11111111-0000-4000-8000-000000000006', BLUE_SPRINGS, [], {}, { closed: 'closed-date' })],
    },
  ],
});
