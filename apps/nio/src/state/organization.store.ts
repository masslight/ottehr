import { create } from 'zustand';
import hornsAndHoovesIcon from '../themes/ottehr/icons/horns-and-hooves-icon.png';
import hornsAndHoovesLogo from '../themes/ottehr/icons/horns-and-hooves-logo.png';

export interface OrganizationDetails {
  name: string;
  street: string;
  street2: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  fax: string;
  email: string;
  website: string;
  industry: string;
  employeeCount: string;
}

interface OrganizationState extends OrganizationDetails {
  logoUrl: string | null;
  iconUrl: string | null;
  updateDetails: (details: OrganizationDetails) => void;
  setLogoUrl: (logoUrl: string | null) => void;
  setIconUrl: (iconUrl: string | null) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useOrganizationStore = create<OrganizationState>()((set) => ({
  name: 'Horns & Hooves',
  street: '4215 Longhorn Trail',
  street2: 'Suite 210',
  city: 'Austin',
  state: 'TX',
  zip: '78745',
  phone: '(512) 555-0147',
  fax: '(512) 555-0148',
  email: 'info@hornsandhooves.com',
  website: 'https://www.hornsandhooves.com',
  industry: 'Ranching & Livestock',
  employeeCount: '120',
  logoUrl: hornsAndHoovesLogo,
  iconUrl: hornsAndHoovesIcon,
  updateDetails: (details) => set(details),
  setLogoUrl: (logoUrl) => set({ logoUrl }),
  setIconUrl: (iconUrl) => set({ iconUrl }),
}));
