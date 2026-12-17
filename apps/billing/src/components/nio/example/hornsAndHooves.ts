import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { NIO_REQUEST_TYPES, NIO_USER_PERMISSIONS, nioBillingFormValues } from '../../../constants/nioPortal';
import type { NioPortalSettings } from '../nioPortalStore';
import iconUrl from './horns-and-hooves-icon.png';
import logoUrl from './horns-and-hooves-logo.png';

// Prototype-only: the Medical Requests Portal's demo organization, as billing staff would see it.
export const HORNS_AND_HOOVES: NonInsuranceOrganizationItem = {
  id: 'example-horns-and-hooves',
  name: 'Horns & Hooves',
  employer: true,
  active: true,
  address: { line1: '4215 Longhorn Trail', line2: 'Suite 210', city: 'Austin', state: 'TX', zip: '78745' },
  contacts: [
    { name: 'Jordan Smith', title: 'HR Director', phone: '(512) 555-0188', email: 'jordan.smith@hornsandhooves.com' },
  ],
  covers: [
    {
      category: 'workers-comp',
      billingMode: 'insurance',
      payer: { id: 'ins-texas-mutual', name: 'Texas Mutual Insurance Company', payerId: 'TXMUT' },
    },
    { category: 'occupational-medicine' },
    { category: 'other' },
  ],
};

export const HORNS_AND_HOOVES_SETTINGS: NioPortalSettings = {
  profile: {
    phone: '(512) 555-0147',
    fax: '(512) 555-0148',
    email: 'info@hornsandhooves.com',
    website: 'https://www.hornsandhooves.com',
    industry: 'Ranching & Livestock',
    employeeCount: '120',
    logoUrl,
    iconUrl,
  },
  users: [
    {
      id: 'user-jordan-smith',
      name: 'Jordan Smith',
      title: 'HR Director',
      phone: '(512) 555-0188',
      email: 'jordan.smith@hornsandhooves.com',
      permissions: NIO_USER_PERMISSIONS,
      active: true,
    },
    {
      id: 'user-dana-whitfield',
      name: 'Dana Whitfield',
      title: 'Office Manager',
      phone: '(512) 555-0122',
      email: 'dana.whitfield@hornsandhooves.com',
      permissions: ['manageUsers', 'payInvoices'],
      active: true,
    },
    {
      id: 'user-miguel-ortega',
      name: 'Miguel Ortega',
      title: 'Safety Coordinator',
      phone: '(737) 555-0196',
      email: 'miguel.ortega@hornsandhooves.com',
      permissions: ['reviewVisits', 'requestVisits'],
      active: true,
    },
    {
      id: 'user-carla-benson',
      name: 'Carla Benson',
      title: 'HR Coordinator',
      phone: '(512) 555-0167',
      email: 'carla.benson@hornsandhooves.com',
      permissions: ['reviewVisits', 'requestVisits'],
      active: false,
    },
  ],
  billing: {
    'medical-clearance': { ...nioBillingFormValues(HORNS_AND_HOOVES, {})['medical-clearance'], offered: true },
  },
  invoicing: {
    autoPay: false,
    electronicRecipient: 'Horns & Hooves — Accounts Payable',
    electronicEmail: 'ap@hornsandhooves.com',
    faxEnabled: false,
    faxRecipient: 'Horns & Hooves — Accounts Payable',
    faxNumber: '(512) 555-0148',
    mailEnabled: false,
    mailAttention: 'ATTN: Accounts Payable',
    mailAddress: { line1: '4215 Longhorn Trail', line2: 'Suite 210', city: 'Austin', state: 'TX', zip: '78745' },
  },
  paymentMethods: [
    { id: 'pm-card-1', kind: 'card', holder: 'Horns & Hooves LLC', lastFour: '4242', expiration: '12/27' },
    { id: 'pm-ach-1', kind: 'ach', holder: 'Horns & Hooves LLC', lastFour: '6789', expiration: '' },
  ],
  enabledServices: [],
  requestTypes: NIO_REQUEST_TYPES,
};
