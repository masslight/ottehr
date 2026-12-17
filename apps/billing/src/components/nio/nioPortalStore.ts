import { create } from 'zustand';
import {
  EMPTY_NIO_PROFILE,
  NioBillingForm,
  NioInvoicing,
  NioPaymentMethod,
  NioPortalUser,
  NioProfile,
  NioRequestType,
} from '../../constants/nioPortal';
import { HORNS_AND_HOOVES, HORNS_AND_HOOVES_SETTINGS } from './example/hornsAndHooves';

export interface NioPortalSettings {
  profile: NioProfile;
  users: NioPortalUser[];
  // Service billing the organization record can't hold yet.
  billing: Partial<NioBillingForm>;
  // Absent until saved; defaults come from the organization's own details.
  invoicing?: NioInvoicing;
  // The first one is the default.
  paymentMethods: NioPaymentMethod[];
  // Keys of the non-insurance charge master's services the organization's users can select.
  enabledServices: string[];
  requestTypes: NioRequestType[];
}

const DEFAULT_SETTINGS: NioPortalSettings = {
  profile: EMPTY_NIO_PROFILE,
  users: [],
  billing: {},
  paymentMethods: [],
  enabledServices: [],
  requestTypes: [],
};

interface NioPortalState {
  byOrganization: Record<string, NioPortalSettings>;
  update: (nioId: string, changes: Partial<NioPortalSettings>) => void;
}

// Prototype-only store: values live in memory, are lost on page reload and are never sent to the backend.
export const useNioPortalStore = create<NioPortalState>()((set) => ({
  byOrganization: { [HORNS_AND_HOOVES.id]: HORNS_AND_HOOVES_SETTINGS },
  update: (nioId, changes) =>
    set((state) => ({
      byOrganization: {
        ...state.byOrganization,
        [nioId]: { ...(state.byOrganization[nioId] ?? DEFAULT_SETTINGS), ...changes },
      },
    })),
}));

export const useNioPortalSettings = (nioId: string): NioPortalSettings =>
  useNioPortalStore((state) => state.byOrganization[nioId] ?? DEFAULT_SETTINGS);
