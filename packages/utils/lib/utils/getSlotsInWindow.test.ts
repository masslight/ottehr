import Oystehr from '@oystehr/sdk';
import { Appointment, Slot } from 'fhir/r4b';
import { describe, expect, it, vi } from 'vitest';
import { getSlotsInWindow } from './scheduleUtils';

const START = '2026-12-07T09:00:00.000-06:00';
const END = '2026-12-07T09:30:00.000-06:00';

const busySlot = (id: string): Slot => ({
  resourceType: 'Slot',
  id,
  status: 'busy',
  start: START,
  end: END,
  schedule: { reference: 'Schedule/sched-1' },
});

const appointmentOn = (id: string, slotId: string, status: Appointment['status']): Appointment => ({
  resourceType: 'Appointment',
  id,
  status,
  start: START,
  end: END,
  slot: [{ reference: `Slot/${slotId}` }],
  participant: [{ actor: { reference: 'Patient/p-1' }, status: 'accepted' }],
});

const oystehrWith = (resources: (Slot | Appointment)[]): { client: Oystehr; search: ReturnType<typeof vi.fn> } => {
  const search = vi.fn().mockResolvedValue({ unbundle: () => resources });
  return { client: { fhir: { search } } as unknown as Oystehr, search };
};

const window = {
  scheduleIds: ['sched-1'],
  fromISO: '2026-12-07T00:00:00.000-06:00',
  toISO: '2026-12-08T00:00:00.000-06:00',
  status: ['busy', 'busy-tentative', 'busy-unavailable'] as Slot['status'][],
};

describe('getSlotsInWindow: a no-show frees its time like a cancelled visit', () => {
  it('drops a busy Slot whose only visit is a no-show, and one whose visit was cancelled', async () => {
    const { client } = oystehrWith([
      busySlot('held'),
      busySlot('no-show'),
      busySlot('cancelled'),
      appointmentOn('a1', 'held', 'booked'),
      appointmentOn('a2', 'no-show', 'noshow'),
      appointmentOn('a3', 'cancelled', 'cancelled'),
    ]);
    const slots = await getSlotsInWindow(window, client);
    expect(slots.map((s) => s.id)).toEqual(['held']);
  });

  it('keeps a Slot with no visit yet (a reservation in progress) and one rebooked after a no-show', async () => {
    const { client } = oystehrWith([
      busySlot('reserved'),
      busySlot('rebooked'),
      appointmentOn('a1', 'rebooked', 'noshow'),
      appointmentOn('a2', 'rebooked', 'booked'),
    ]);
    const slots = await getSlotsInWindow(window, client);
    expect(slots.map((s) => s.id)).toEqual(['reserved', 'rebooked']);
  });

  it('asks FHIR for the visits on the slots in the same search', async () => {
    const { client, search } = oystehrWith([]);
    await getSlotsInWindow(window, client);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceType: 'Slot',
        params: expect.arrayContaining([{ name: '_revinclude', value: 'Appointment:slot' }]),
      })
    );
  });
});
