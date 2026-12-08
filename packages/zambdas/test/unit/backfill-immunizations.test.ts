// The one-time backfill: an Immunization history record for every vaccine order administered before the records
// were written with the administration. A dry run writes nothing, and a second run creates nothing.
import Oystehr from '@oystehr/sdk';
import { Immunization, MedicationAdministration } from 'fhir/r4b';
import { getImmunizationAdministrationId } from 'utils/lib/fhir/immunization';
import { IMMUNIZATION_ORDER_TAG_CODE, IMMUNIZATION_ORDER_TAG_SYSTEM } from 'utils/lib/fhir/medication-administration';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backfillImmunizations } from '../../src/scripts/backfill-immunizations.helpers';

const order = (id: string, status: MedicationAdministration['status'] = 'completed'): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  id,
  meta: { tag: [{ system: IMMUNIZATION_ORDER_TAG_SYSTEM, code: IMMUNIZATION_ORDER_TAG_CODE }] },
  status,
  subject: { reference: 'Patient/maya' },
  context: { reference: 'Encounter/enc-1' },
  effectiveDateTime: '2026-11-10T10:15:00.000Z',
  medicationReference: { reference: '#medication' },
  contained: [{ resourceType: 'Medication', id: 'medication', code: { text: 'Tdap' } }],
});

/** A project holding these orders and Immunizations; created Immunizations are kept, as the server would. */
const fakeProject = (
  orders: MedicationAdministration[],
  immunizations: Immunization[] = []
): { oystehr: Oystehr; create: ReturnType<typeof vi.fn>; immunizations: Immunization[] } => {
  const create = vi.fn(async (resource: Immunization) => {
    const created = { ...resource, id: `imm-${immunizations.length + 1}` };
    immunizations.push(created);
    return created;
  });
  const search = vi.fn(
    async ({ resourceType, params }: { resourceType: string; params: { name: string; value: string }[] }) => {
      if (resourceType === 'MedicationAdministration') {
        const offset = Number(params.find((param) => param.name === '_offset')?.value ?? 0);
        const count = Number(params.find((param) => param.name === '_count')?.value ?? orders.length);
        const page = orders.slice(offset, offset + count);
        return { unbundle: () => page };
      }
      const page = [...immunizations];
      return {
        resourceType: 'Bundle',
        total: page.length,
        entry: page.map((resource) => ({ resource, search: { mode: 'match' } })),
        unbundle: () => page,
      };
    }
  );
  return { oystehr: { fhir: { search, create } } as unknown as Oystehr, create, immunizations };
};

describe('backfillImmunizations', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes nothing on a dry run and says what it would create', async () => {
    const { oystehr, create } = fakeProject([order('order-1'), order('order-2', 'on-hold')]);

    const stats = await backfillImmunizations(oystehr, true);

    expect(create).not.toHaveBeenCalled();
    expect(stats).toEqual({ examined: 2, created: 2, existing: 0, skipped: 0, failed: 0 });
  });

  it('creates one record per administered order, linked to it, and a second run creates nothing', async () => {
    const { oystehr, create, immunizations } = fakeProject([order('order-1'), order('order-2', 'on-hold')]);

    expect(await backfillImmunizations(oystehr, false)).toEqual({
      examined: 2,
      created: 2,
      existing: 0,
      skipped: 0,
      failed: 0,
    });
    expect(immunizations.map(getImmunizationAdministrationId)).toEqual(['order-1', 'order-2']);
    expect(immunizations.every((immunization) => immunization.status === 'completed')).toBe(true);

    create.mockClear();
    expect(await backfillImmunizations(oystehr, false)).toEqual({
      examined: 2,
      created: 0,
      existing: 2,
      skipped: 0,
      failed: 0,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('counts a failed order and carries on with the rest', async () => {
    const { oystehr, create } = fakeProject([order('order-1'), order('order-2')]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    create.mockRejectedValueOnce(new Error('boom'));

    const stats = await backfillImmunizations(oystehr, false);

    expect(create).toHaveBeenCalledTimes(2);
    expect(stats).toMatchObject({ examined: 2, created: 1, failed: 1 });
  });
});
