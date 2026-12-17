import { create } from 'zustand';

export const PERMISSION_LABELS = {
  manageOrg: 'Manage Organization',
  manageUsers: 'Manage Users',
  manageServices: 'Manage Services',
  payInvoices: 'Pay Invoices',
  reviewVisits: 'Review Employee Visits',
  requestVisits: 'Request / Authorize Visits',
} as const;

export type PermissionKey = keyof typeof PERMISSION_LABELS;

export type OrgUserPermissions = Record<PermissionKey, boolean>;

export interface OrgUser {
  id: string;
  name: string;
  title: string;
  phone: string;
  isMobile: boolean;
  email: string;
  permissions: OrgUserPermissions;
  // Disabled users keep their record but can no longer access the portal.
  active: boolean;
}

// What the invite / edit form collects; status is changed separately.
export type OrgUserDetails = Omit<OrgUser, 'id' | 'active'>;

export const NO_PERMISSIONS: OrgUserPermissions = {
  manageOrg: false,
  manageUsers: false,
  manageServices: false,
  payInvoices: false,
  reviewVisits: false,
  requestVisits: false,
};

interface UsersState {
  users: OrgUser[];
  addUser: (user: OrgUserDetails) => void;
  updateUser: (id: string, updates: OrgUserDetails) => void;
  setUserActive: (id: string, active: boolean) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useUsersStore = create<UsersState>()((set) => ({
  users: [
    {
      id: 'user-jordan-smith',
      name: 'Jordan Smith',
      title: 'HR Director',
      phone: '(512) 555-0188',
      isMobile: true,
      email: 'jordan.smith@hornsandhooves.com',
      permissions: {
        manageOrg: true,
        manageUsers: true,
        manageServices: true,
        payInvoices: true,
        reviewVisits: true,
        requestVisits: true,
      },
      active: true,
    },
    {
      id: 'user-dana-whitfield',
      name: 'Dana Whitfield',
      title: 'Office Manager',
      phone: '(512) 555-0122',
      isMobile: false,
      email: 'dana.whitfield@hornsandhooves.com',
      permissions: { ...NO_PERMISSIONS, manageUsers: true, payInvoices: true },
      active: true,
    },
    {
      id: 'user-miguel-ortega',
      name: 'Miguel Ortega',
      title: 'Safety Coordinator',
      phone: '(737) 555-0196',
      isMobile: true,
      email: 'miguel.ortega@hornsandhooves.com',
      permissions: { ...NO_PERMISSIONS, reviewVisits: true, requestVisits: true },
      active: true,
    },
    {
      id: 'user-carla-benson',
      name: 'Carla Benson',
      title: 'HR Coordinator',
      phone: '(512) 555-0167',
      isMobile: true,
      email: 'carla.benson@hornsandhooves.com',
      permissions: { ...NO_PERMISSIONS, reviewVisits: true, requestVisits: true },
      active: false,
    },
  ],
  addUser: (user) => set((state) => ({ users: [...state.users, { ...user, id: crypto.randomUUID(), active: true }] })),
  updateUser: (id, updates) =>
    set((state) => ({ users: state.users.map((user) => (user.id === id ? { ...user, ...updates } : user)) })),
  setUserActive: (id, active) =>
    set((state) => ({ users: state.users.map((user) => (user.id === id ? { ...user, active } : user)) })),
}));
