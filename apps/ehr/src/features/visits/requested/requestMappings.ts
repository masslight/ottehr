import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { RequestedService, RequestedServiceKind } from './requestedVisits';

export interface MappedPick {
  id: string;
  name: string;
}

export interface ServiceMapping {
  tests: MappedPick[];
  medications: MappedPick[];
  procedures: MappedPick[];
}

/** One charge master's mappings, by service. */
export type RequestMappings = Partial<Record<string, ServiceMapping>>;

export const EMPTY_MAPPING: ServiceMapping = { tests: [], medications: [], procedures: [] };

const PICKS_OF_KIND = { test: 'tests', medication: 'medications', procedure: 'procedures' } as const satisfies Record<
  RequestedServiceKind,
  keyof ServiceMapping
>;

interface RequestMappingsState {
  mappingsByChargeMaster: Partial<Record<string, RequestMappings>>;
  setPicks: (chargeMasterId: string, serviceId: string, type: keyof ServiceMapping, picks: MappedPick[]) => void;
}

// Prototype-only store: mappings are kept in this browser and are not shared with other users.
export const useRequestMappingsStore = create<RequestMappingsState>()(
  persist(
    (set) => ({
      mappingsByChargeMaster: {},
      setPicks: (chargeMasterId, serviceId, type, picks) =>
        set(({ mappingsByChargeMaster }) => {
          const mappings = mappingsByChargeMaster[chargeMasterId] ?? {};
          return {
            mappingsByChargeMaster: {
              ...mappingsByChargeMaster,
              [chargeMasterId]: {
                ...mappings,
                [serviceId]: { ...(mappings[serviceId] ?? EMPTY_MAPPING), [type]: picks },
              },
            },
          };
        }),
    }),
    { name: 'prototype.requestMappings' }
  )
);

/**
 * What a requested service puts on the visit, for one kind of chart item. A mapped service brings its
 * quick picks; a service with no mapping brings itself, under its own kind.
 */
export const resolveServiceItems = (
  service: RequestedService,
  kind: RequestedServiceKind,
  mappings: RequestMappings
): MappedPick[] => {
  const mapping = mappings[service.id];
  const isMapped = !!mapping && Object.values(mapping).some((picks: MappedPick[]) => picks.length > 0);
  if (isMapped) return mapping[PICKS_OF_KIND[kind]];
  return service.kind === kind ? [{ id: service.id, name: service.display }] : [];
};
