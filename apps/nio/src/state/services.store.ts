import { create } from 'zustand';

export interface ChargeMasterService {
  id: string;
  description: string;
  amount: number;
}

// Mock of the non-insurance charge master until the prototype talks to billing.
export const NON_INSURANCE_CHARGE_MASTER: ChargeMasterService[] = [
  { id: 'acoustic-reflex-testing', description: 'ACOUSTIC REFLEX TESTING', amount: 55 },
  { id: 'audiogram-annual', description: 'AUDIOGRAM, ANNUAL', amount: 75 },
  { id: 'audiogram-baseline', description: 'AUDIOGRAM, BASELINE', amount: 85 },
  { id: 'breath-alcohol', description: 'BREATH ALCOHOL', amount: 45 },
  { id: 'cbc-with-differential', description: 'CBC WITH DIFFERENTIAL', amount: 35 },
  { id: 'comprehensive-metabolic-panel', description: 'COMPREHENSIVE METABOLIC PANEL', amount: 45 },
  { id: 'dot-physical', description: 'DOT PHYSICAL', amount: 145 },
  { id: 'dot-recertification-exam', description: 'DOT RECERTIFICATION EXAM', amount: 125 },
  { id: 'dot-sap-return-to-duty-drug-screen', description: 'DOT SAP RETURN-TO-DUTY DRUG SCREEN', amount: 95 },
  { id: 'drug-screen-collection-only', description: 'DRUG SCREEN COLLECTION ONLY', amount: 25 },
  { id: 'ekg-12-lead', description: 'EKG, 12 LEAD WITH INTERPRETATION', amount: 95 },
  { id: 'ergonomic-assessment', description: 'ERGONOMIC ASSESSMENT', amount: 150 },
  { id: 'hair-follicle-drug-screen', description: 'HAIR FOLLICLE DRUG SCREEN', amount: 125 },
  { id: 'hearing-conservation-education', description: 'HEARING CONSERVATION EDUCATION', amount: 40 },
  { id: 'heavy-metals-panel', description: 'HEAVY METALS PANEL', amount: 110 },
  { id: 'hepatitis-b-titer', description: 'HEPATITIS B TITER', amount: 55 },
  { id: 'hepatitis-b-vaccine', description: 'HEPATITIS B VACCINE, PER DOSE', amount: 65 },
  { id: 'influenza-vaccine', description: 'INFLUENZA VACCINE', amount: 40 },
  { id: 'lab-based-10-panel-drug-screen', description: 'LAB-BASED 10 PANEL DRUG SCREEN', amount: 85 },
  { id: 'laceration-repair-simple', description: 'LACERATION REPAIR, SIMPLE', amount: 210 },
  { id: 'lead-blood-level', description: 'LEAD, BLOOD LEVEL', amount: 55 },
  { id: 'lift-test', description: 'LIFT TEST / FUNCTIONAL CAPACITY SCREEN', amount: 95 },
  { id: 'lipid-panel', description: 'LIPID PANEL', amount: 40 },
  { id: 'mmr-titer', description: 'MMR TITER', amount: 60 },
  { id: 'mmr-vaccine', description: 'MMR VACCINE', amount: 85 },
  { id: 'non-dot-physical', description: 'NON-DOT PHYSICAL', amount: 125 },
  { id: 'office-visit-new-injury', description: 'OFFICE VISIT, NEW INJURY', amount: 165 },
  { id: 'office-visit-recheck', description: 'OFFICE VISIT, RECHECK', amount: 110 },
  { id: 'pulmonary-function-test-full', description: 'PULMONARY FUNCTION TEST, FULL', amount: 140 },
  { id: 'quantiferon-tb-gold', description: 'QUANTIFERON TB GOLD', amount: 95 },
  { id: 'rapid-10-panel-drug-screen', description: 'RAPID 10 PANEL IN-HOUSE DRUG SCREEN', amount: 65 },
  { id: 'rapid-5-panel-drug-screen', description: 'RAPID 5 PANEL IN-HOUSE DRUG SCREEN', amount: 50 },
  { id: 'respirator-fit-test', description: 'RESPIRATOR FIT TEST', amount: 60 },
  { id: 'return-to-work-evaluation', description: 'RETURN-TO-WORK EVALUATION', amount: 115 },
  { id: 'spirometry', description: 'SPIROMETRY', amount: 75 },
  { id: 'suture-removal', description: 'SUTURE REMOVAL', amount: 55 },
  { id: 'tb-skin-test-ppd', description: 'TB SKIN TEST (PPD)', amount: 35 },
  { id: 'tdap-vaccine', description: 'TETANUS-DIPHTHERIA (TDAP) VACCINE', amount: 55 },
  { id: 'urinalysis', description: 'URINALYSIS', amount: 25 },
  { id: 'varicella-titer', description: 'VARICELLA TITER', amount: 60 },
  { id: 'venipuncture', description: 'VENIPUNCTURE / BLOOD DRAW', amount: 15 },
  { id: 'vision-screen-ishihara', description: 'VISION SCREEN, ISHIHARA COLOR', amount: 25 },
  { id: 'vision-screen-titmus', description: 'VISION SCREEN, TITMUS', amount: 35 },
  { id: 'visual-acuity-snellens-chart', description: "VISUAL ACUITY-SNELLEN'S CHART", amount: 20 },
  { id: 'xray-chest-2-views', description: 'X-RAY, CHEST, 2 VIEWS', amount: 110 },
  { id: 'xray-extremity-2-views', description: 'X-RAY, EXTREMITY, 2 VIEWS', amount: 95 },
  { id: 'xray-lumbar-spine', description: 'X-RAY, LUMBAR SPINE, 2-3 VIEWS', amount: 130 },
];

export const formatServiceAmount = (amount: number): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

export const getServiceById = (id: string): ChargeMasterService | undefined =>
  NON_INSURANCE_CHARGE_MASTER.find((service) => service.id === id);

export interface Protocol {
  id: string;
  name: string;
  serviceIds: string[];
}

// Services turned on for this organization by default in the prototype.
const DEFAULT_ENABLED_SERVICE_IDS = [
  'acoustic-reflex-testing',
  'breath-alcohol',
  'non-dot-physical',
  'rapid-10-panel-drug-screen',
  'rapid-5-panel-drug-screen',
  'respirator-fit-test',
  'spirometry',
  'urinalysis',
  'visual-acuity-snellens-chart',
  'xray-chest-2-views',
];

const DEFAULT_PROTOCOLS: Protocol[] = [
  {
    id: 'pre-employment-physical-testing',
    name: 'PRE-EMPLOYMENT PHYSICAL & TESTING',
    serviceIds: ['breath-alcohol', 'non-dot-physical', 'rapid-5-panel-drug-screen', 'visual-acuity-snellens-chart'],
  },
  {
    id: 'pre-employment-fitness-physical-testing',
    name: 'PRE EMPLOYMENT FITNESS PHYSICAL & TESTING',
    serviceIds: [
      'acoustic-reflex-testing',
      'non-dot-physical',
      'rapid-10-panel-drug-screen',
      'respirator-fit-test',
      'spirometry',
      'urinalysis',
      'visual-acuity-snellens-chart',
      'xray-chest-2-views',
    ],
  },
];

interface ServicesState {
  enabledServiceIds: Record<string, boolean>;
  toggleService: (id: string) => void;
  protocols: Protocol[];
  addProtocol: (protocol: Omit<Protocol, 'id'>) => void;
  updateProtocol: (id: string, updates: Omit<Protocol, 'id'>) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useServicesStore = create<ServicesState>()((set) => ({
  enabledServiceIds: Object.fromEntries(DEFAULT_ENABLED_SERVICE_IDS.map((id) => [id, true])),
  toggleService: (id) =>
    set((state) => ({
      enabledServiceIds: { ...state.enabledServiceIds, [id]: !state.enabledServiceIds[id] },
    })),
  protocols: DEFAULT_PROTOCOLS,
  addProtocol: (protocol) =>
    set((state) => ({ protocols: [...state.protocols, { ...protocol, id: crypto.randomUUID() }] })),
  updateProtocol: (id, updates) =>
    set((state) => ({
      protocols: state.protocols.map((protocol) => (protocol.id === id ? { ...updates, id } : protocol)),
    })),
}));
