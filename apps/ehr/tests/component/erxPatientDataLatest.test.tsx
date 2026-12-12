import { renderHook } from '@testing-library/react';
import { DateTime } from 'luxon';
import { describe, expect, it, vi } from 'vitest';

// The original prescription's visit (March) has a weight; a later visit (June) has a newer one.
const march = { resourceId: 'w-march', value: 14, lastUpdated: '2026-03-02T10:00:00.000Z' };
const june = { resourceId: 'w-june', value: 16, lastUpdated: '2026-06-10T10:00:00.000Z' };
const marchHeight = { resourceId: 'h-march', value: 95, lastUpdated: '2026-03-02T10:00:00.000Z' };
const juneHeight = { resourceId: 'h-june', value: 98, lastUpdated: '2026-06-10T10:00:00.000Z' };

vi.mock('../../src/features/visits/shared/components/vitals/hooks/useGetVitals', () => ({
  useGetVitals: () => ({ data: { 'vital-weight': [march], 'vital-height': [marchHeight] } }),
  useGetHistoricalVitals: () => ({ data: { 'vital-weight': [], 'vital-height': [] } }),
  useGetAllPatientVitals: () => ({
    data: { 'vital-weight': [june, march], 'vital-height': [juneHeight, marchHeight] },
  }),
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'enc-page' } }),
}));

vi.mock('../../src/features/visits/shared/hooks/useVisitNote', () => ({
  useVisitNote: () => ({ data: undefined }),
}));

import { useErxPatientData } from '../../src/features/visits/in-person/components/erx/erxPatientData';

describe('eRx height and weight sent with an order or approval', () => {
  it("is the patient's latest from any visit, with its date, even a visit after this one", () => {
    const { result } = renderHook(() => useErxPatientData());
    expect(result.current.vitals).toEqual({
      height: { value: 98, unit: 'cm', measuredDate: DateTime.fromISO(juneHeight.lastUpdated).toLocal().toISODate() },
      weight: { value: 16, unit: 'kg', measuredDate: DateTime.fromISO(june.lastUpdated).toLocal().toISODate() },
    });
  });
});
