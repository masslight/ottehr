import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter } from 'fhir/r4b';
import { EASY_CHART_VISIT_LOCKED_MESSAGE } from 'utils/lib/easy-chart/access';
import { APPOINTMENT_LOCKED_META_TAG, ENCOUNTER_LOCKED_META_TAG } from 'utils/lib/fhir/constants';
import { FOLLOWUP_SYSTEMS } from 'utils/lib/fhir/encounter';
import { RoleType } from 'utils/lib/types/api/user.types';
import { PRACTITIONER_CODINGS } from 'utils/lib/types/data/appointments/appointments.types';
import { describe, expect, it, vi } from 'vitest';
import { assertVisitAllowsOrders, assertVisitIsEditable, isVisitLocked } from './visit-lock';

/** An Oystehr client whose Encounter search returns exactly these resources. */
const oystehrReturning = (...resources: (Encounter | Appointment)[]): Oystehr =>
  ({ fhir: { search: async () => ({ unbundle: () => resources }) } }) as unknown as Oystehr;

const appointment = (locked: boolean): Appointment => ({
  resourceType: 'Appointment',
  id: 'appt-1',
  status: 'fulfilled',
  participant: [],
  ...(locked ? { meta: { tag: [APPOINTMENT_LOCKED_META_TAG] } } : {}),
});

const encounter = (options: { followup?: boolean; locked?: boolean } = {}): Encounter => ({
  resourceType: 'Encounter',
  id: 'enc-1',
  status: 'in-progress',
  class: { code: 'AMB' },
  ...(options.followup
    ? { type: [{ coding: [{ system: FOLLOWUP_SYSTEMS.type.url, code: FOLLOWUP_SYSTEMS.type.code }] }] }
    : {}),
  ...(options.locked ? { meta: { tag: [ENCOUNTER_LOCKED_META_TAG] } } : {}),
});

describe('isVisitLocked', () => {
  it('reads a regular visit lock from its Appointment', async () => {
    expect(await isVisitLocked(oystehrReturning(encounter(), appointment(true)), 'enc-1')).toBe(true);
    expect(await isVisitLocked(oystehrReturning(encounter(), appointment(false)), 'enc-1')).toBe(false);
  });

  it('ignores an Encounter lock tag on a regular visit, as the EHR does', async () => {
    expect(await isVisitLocked(oystehrReturning(encounter({ locked: true }), appointment(false)), 'enc-1')).toBe(false);
  });

  it('reads an annotation follow-up lock from its Encounter', async () => {
    expect(await isVisitLocked(oystehrReturning(encounter({ followup: true, locked: true })), 'enc-1')).toBe(true);
    expect(await isVisitLocked(oystehrReturning(encounter({ followup: true })), 'enc-1')).toBe(false);
  });

  it('refuses an unknown encounter', async () => {
    await expect(isVisitLocked(oystehrReturning(), 'enc-1')).rejects.toMatchObject({
      message: 'The visit could not be found',
    });
  });
});

describe('assertVisitIsEditable', () => {
  it('throws for a locked visit and passes an open one', async () => {
    await expect(
      assertVisitIsEditable(oystehrReturning(encounter(), appointment(true)), 'enc-1', 'test')
    ).rejects.toMatchObject({ message: EASY_CHART_VISIT_LOCKED_MESSAGE });
    await expect(
      assertVisitIsEditable(oystehrReturning(encounter(), appointment(false)), 'enc-1', 'test')
    ).resolves.toBeUndefined();
  });
});

describe('assertVisitAllowsOrders', () => {
  const attender = PRACTITIONER_CODINGS.Attender[0];
  // A cancelled visit's encounter is not in progress; getInPersonVisitStatus treats an in-progress one as active.
  const inactiveEncounter = (): Encounter => ({ ...encounter(), status: 'planned' });
  const withAttending = (): Encounter => ({
    ...inactiveEncounter(),
    participant: [{ type: [{ coding: [attender] }], individual: { reference: 'Practitioner/p1' } }],
  });
  const apptWithStatus = (status: Appointment['status']): Appointment => ({ ...appointment(false), status });

  // roles: undefined = no Oystehr user owns the Practitioner (unresolved identity)
  const client = (resources: (Encounter | Appointment)[], roles?: string[]): { oystehr: Oystehr; listV2: any } => {
    const listV2 = vi.fn(async () => ({ data: roles ? [{ id: 'u1' }] : [] }));
    const oystehr = {
      fhir: { search: async () => ({ unbundle: () => resources }) },
      user: { listV2, get: async () => ({ roles: (roles ?? []).map((name) => ({ name })) }) },
    } as unknown as Oystehr;
    return { oystehr, listV2 };
  };

  it('refuses a cancelled or no-show visit with no attending provider', async () => {
    for (const status of ['cancelled', 'noshow'] as const) {
      await expect(
        assertVisitAllowsOrders(client([inactiveEncounter(), apptWithStatus(status)]).oystehr, 'enc-1', 'test')
      ).rejects.toMatchObject({ message: expect.stringContaining('no attending provider') });
    }
  });

  it('allows a cancelled visit whose attending provider still holds the Provider role', async () => {
    const { oystehr } = client([withAttending(), apptWithStatus('cancelled')], [RoleType.Provider]);
    await expect(assertVisitAllowsOrders(oystehr, 'enc-1', 'test')).resolves.toBeUndefined();
  });

  it('refuses a cancelled visit whose attending provider was deactivated or lost the Provider role', async () => {
    for (const roles of [[RoleType.Provider, RoleType.Inactive], [RoleType.Staff]]) {
      const { oystehr } = client([withAttending(), apptWithStatus('cancelled')], roles);
      await expect(assertVisitAllowsOrders(oystehr, 'enc-1', 'test')).rejects.toMatchObject({
        message: expect.stringContaining('no attending provider'),
      });
    }
  });

  it('allows a cancelled visit whose attending provider cannot be resolved to a user', async () => {
    const { oystehr } = client([withAttending(), apptWithStatus('cancelled')], undefined);
    await expect(assertVisitAllowsOrders(oystehr, 'enc-1', 'test')).resolves.toBeUndefined();
  });

  it('skips the roles lookup for visits that are not cancelled or no-show', async () => {
    const { oystehr, listV2 } = client([withAttending(), apptWithStatus('arrived')], [RoleType.Staff]);
    await expect(assertVisitAllowsOrders(oystehr, 'enc-1', 'test')).resolves.toBeUndefined();
    expect(listV2).not.toHaveBeenCalled();
  });

  it('leaves a signed visit to the existing behavior', async () => {
    const { oystehr } = client([encounter(), appointment(true)]);
    await expect(assertVisitAllowsOrders(oystehr, 'enc-1', 'test')).resolves.toBeUndefined();
  });
});

describe('assertVisitIsEditable on cancelled and no-show visits', () => {
  const attender = PRACTITIONER_CODINGS.Attender[0];
  const inactive: Encounter = { ...encounter(), status: 'planned' };
  const withAttending: Encounter = {
    ...inactive,
    participant: [{ type: [{ coding: [attender] }], individual: { reference: 'Practitioner/p1' } }],
  };
  const cancelled = (locked = false): Appointment => ({ ...appointment(locked), status: 'cancelled' });
  const client = (resources: (Encounter | Appointment)[], roles?: string[]): Oystehr =>
    ({
      fhir: { search: async () => ({ unbundle: () => resources }) },
      user: {
        listV2: async () => ({ data: roles ? [{ id: 'u1' }] : [] }),
        get: async () => ({ roles: (roles ?? []).map((name) => ({ name })) }),
      },
    }) as unknown as Oystehr;

  it('refuses a cancelled visit without a provider, or with a stale one', async () => {
    await expect(assertVisitIsEditable(client([inactive, cancelled()]), 'enc-1', 'test')).rejects.toMatchObject({
      message: expect.stringContaining('no attending provider'),
    });
    await expect(
      assertVisitIsEditable(client([withAttending, cancelled()], [RoleType.Inactive]), 'enc-1', 'test')
    ).rejects.toMatchObject({ message: expect.stringContaining('no attending provider') });
  });

  it('allows a cancelled visit with a valid provider', async () => {
    await expect(
      assertVisitIsEditable(client([withAttending, cancelled()], [RoleType.Provider]), 'enc-1', 'test')
    ).resolves.toBeUndefined();
  });

  it('keeps the signed-lock error when the visit is both signed and cancelled', async () => {
    await expect(assertVisitIsEditable(client([inactive, cancelled(true)]), 'enc-1', 'test')).rejects.toMatchObject({
      message: EASY_CHART_VISIT_LOCKED_MESSAGE,
    });
  });
});
