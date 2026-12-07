import { DateTime } from 'luxon';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import {
  ALL_CLAIM_STATUS_OPTIONS_2,
  AR_STAGE,
  CLAIM_STATUS_FIELDS,
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusValues,
  emptyClaimStatusValues,
  formatClaimStatusValue,
} from 'utils/lib/types/data/billing/claim-status';
import { COMMON_MODIFIERS, FILTER_DEFS, FilterId } from './filterCatalog';
import { ActiveFilter, isFilterSet } from './filterValues';

// DESIGN PROTOTYPE — made-up claims and option lists standing in for what the app would load, and a
// small in-memory matcher so the prototype's filters visibly narrow the list.

const PAYERS: { name: string; payerId: string }[] = [
  { name: 'Aetna', payerId: '60054' },
  { name: 'Anthem Blue Cross', payerId: '47198' },
  { name: 'BCBS of Illinois', payerId: '00621' },
  { name: 'Cigna', payerId: '62308' },
  { name: 'Humana', payerId: '61101' },
  { name: 'Kaiser Permanente', payerId: '94135' },
  { name: 'Medicaid of New York', payerId: 'NYDOH' },
  { name: 'Medicare Part B', payerId: '04112' },
  { name: 'Molina Healthcare', payerId: '38333' },
  { name: 'Oscar Health', payerId: 'OSCAR' },
  { name: 'Tricare East', payerId: 'TREST' },
  { name: 'UnitedHealthcare', payerId: '87726' },
];

const payerLabel = (payer: { name: string; payerId: string }): string => `${payer.name} (${payer.payerId})`;

const TAGS = [
  'urgent',
  'on-hold',
  'needs-auth',
  'appeal',
  'timely-filing',
  'coding-review',
  'missing-eob',
  'secondary-pending',
  'credentialing',
];

const SERVICES = [
  'Urgent Care',
  'Primary Care',
  'Occupational Medicine',
  'Workers Comp',
  'Telemed',
  'Behavioral Health',
];

const PATIENTS = [
  'Avery Castellanos',
  'Bianca Thornwood',
  'Callum Whitlock',
  'Delia Marchetti',
  'Emeka Oyelaran',
  'Fiona Gallagher-Reyes',
  'Gideon Achterberg',
  'Hana Kobayashi',
  'Imani Okonkwo',
  'Jonas Lindqvist',
  'Keisha Abernathy',
  'Leandro Vasconcelos',
  'Mirela Popescu',
  'Nikhil Ramaswamy',
  'Odette Beaumont',
  'Priya Venkataraman',
  'Quentin Hargreaves',
  'Rosalind Okafor',
  'Santiago Bermudez',
  'Tamsin Fairweather',
];

const NON_INSURANCE_ORGS = [
  'Acme Logistics',
  'City of Lakeview',
  'Northwind Staffing',
  'Riverbend School District',
  'Summit Construction Co.',
];

const RENDERING_PROVIDERS = [
  'Amara Okafor, MD',
  'Benjamin Castellan, DO',
  'Chidi Nwosu, NP',
  'Daniela Ferreira, PA-C',
  'Elise Marchand, MD',
  'Farid Rahimi, MD',
];

const ORDERING_PROVIDERS = ['Gwen Halloran, MD', 'Hiro Tanaka, MD', 'Ines Dufour, NP'];

const BILLING_PROVIDERS = ['Ottehr Medical Group', 'Ottehr Urgent Care PLLC', 'Lakeview Family Practice'];

const FACILITIES = [
  'Downtown Clinic',
  'Lakeview Clinic',
  'Northside Urgent Care',
  'Riverbend Occupational Health',
  'Telemed',
];

const GUARDIANS = ['Marisol Castellanos', 'Theo Whitlock', 'Ngozi Okonkwo', 'Greta Lindqvist'];

const CPT_CODES = [
  '99203',
  '99204',
  '99213',
  '99214',
  '87880',
  '81002',
  '93000',
  '71046',
  '90471',
  '36415',
  '96372',
  'J1100',
  'J3301',
];

const DIAGNOSIS_CODES = [
  'J02.9',
  'J06.9',
  'J20.9',
  'R05.9',
  'R50.9',
  'S93.401A',
  'M54.50',
  'N39.0',
  'H66.90',
  'L03.90',
];

const NDC_CODES = ['00409-4888-10', '00003-0293-05', '63323-0165-01'];

const PLAN_TYPES = ['PPO', 'HMO', 'EPO', 'POS', 'Medicaid', 'Medicare Part B', 'Commercial Insurance Co', 'Self Pay'];

const CLAIM_TYPE_LABELS = { professional: 'Professional', institutional: 'Institutional' } as const;

// The suggestions a selection filter offers. Fixed lists are the app's real ones; the rest stand in
// for searches the app would run.
export function getFilterOptions(filterId: FilterId): string[] {
  switch (filterId) {
    case 'payer':
      return PAYERS.map(payerLabel);
    case 'tags':
      return TAGS;
    case 'arStage':
      return CLAIM_STATUS_FIELDS_BY_KEY.arStage.options.map((o) => o.label);
    case 'status':
      return ALL_CLAIM_STATUS_OPTIONS_2.map((o) => o.label);
    case 'claimType':
      return Object.values(CLAIM_TYPE_LABELS);
    case 'insuranceType':
      return VALUE_SETS.insuranceTypeOptions.map((o) => o.label);
    case 'service':
      return SERVICES;
    case 'patient':
      return PATIENTS;
    case 'nonInsuranceOrg':
      return NON_INSURANCE_ORGS;
    case 'renderingProvider':
      return RENDERING_PROVIDERS;
    case 'billingProvider':
      return BILLING_PROVIDERS;
    case 'facility':
      return FACILITIES;
    case 'modifier':
      return COMMON_MODIFIERS;
    default:
      return [];
  }
}

export interface MockClaim {
  id: string;
  type: keyof typeof CLAIM_TYPE_LABELS;
  statuses: ClaimStatusValues;
  patientName: string;
  payerName: string;
  payerId: string;
  nonInsurancePayerName: string;
  planType: string;
  service: string;
  serviceDate: string;
  createdDate: string;
  facility: string;
  renderingProvider: string;
  billingProvider: string;
  orderingProvider: string;
  responsibleParty: string;
  tags: string[];
  cptCodes: string[];
  diagnosisCodes: string[];
  modifiers: string[];
  ndcCodes: string[];
  drugQuantities: number[];
  billed: number;
  allowed: number;
  insurancePaid: number;
  patientResp: number | null;
  patientPaid: number;
  claimBalance: number;
  adjudicated: boolean;
}

// The day the prototype pretends it is, so the claims don't shift from one visit to the next.
export const MOCK_TODAY = '2026-12-07';

// Small seeded generator (mulberry32) so every load shows the same claims.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMockClaims(count: number): MockClaim[] {
  const random = seededRandom(20261207);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const pickSome = <T>(list: readonly T[], howMany: number): T[] => {
    const pool = [...list];
    const chosen: T[] = [];
    while (chosen.length < howMany && pool.length) {
      chosen.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    }
    return chosen;
  };
  const money = (value: number): number => Math.round(value * 100) / 100;
  const today = DateTime.fromISO(MOCK_TODAY);

  return Array.from({ length: count }, (_, index): MockClaim => {
    const stageRoll = random();
    const arStage =
      stageRoll < 0.58 ? AR_STAGE.insurancePayer : stageRoll < 0.85 ? AR_STAGE.patient : AR_STAGE.nonInsurancePayer;
    const statuses = { ...emptyClaimStatusValues(), arStage };

    const billed = money(80 + Math.floor(random() * 225) * 5);
    let allowed = 0;
    let insurancePaid = 0;
    let patientResp: number | null = null;
    let patientPaid = 0;
    let adjudicated = false;

    if (arStage === AR_STAGE.insurancePayer) {
      statuses.insuranceArStatus = pick(['created', 'submitted', 'submitted', 'adjudicated', 'finalized']);
      statuses.insurancePaidStatus = 'unpaid';
      if (['adjudicated', 'finalized'].includes(statuses.insuranceArStatus)) {
        adjudicated = true;
        statuses.adjudicationStatus = pick(['approved', 'approved', 'approved', 'denied', 'rejected']);
        if (statuses.adjudicationStatus === 'approved') {
          allowed = money(billed * (0.45 + random() * 0.45));
          statuses.insurancePaidStatus = pick(['fully-paid', 'partially-paid']);
          patientResp = money(allowed * pick([0, 0.1, 0.2, 0.3]));
          insurancePaid = money((allowed - patientResp) * (statuses.insurancePaidStatus === 'fully-paid' ? 1 : 0.6));
        }
      }
    } else if (arStage === AR_STAGE.patient) {
      adjudicated = true;
      statuses.insuranceArStatus = 'finalized';
      statuses.adjudicationStatus = 'approved';
      statuses.insurancePaidStatus = 'fully-paid';
      allowed = money(billed * (0.45 + random() * 0.45));
      patientResp = money(allowed * pick([0.1, 0.2, 0.3, 0.5]));
      insurancePaid = money(allowed - patientResp);
      statuses.patientArStatus = pick(['not-invoiced', 'ready-to-invoice', 'invoiced', 'invoiced', 'finalized']);
      statuses.patientPaidStatus =
        statuses.patientArStatus === 'finalized' ? 'fully-paid' : pick(['unpaid', 'unpaid', 'partially-paid']);
      patientPaid =
        statuses.patientPaidStatus === 'fully-paid'
          ? patientResp
          : statuses.patientPaidStatus === 'partially-paid'
          ? money(patientResp / 2)
          : 0;
    } else {
      statuses.nonInsuranceArStatus = pick(['created', 'ready-to-invoice', 'invoiced', 'finalized']);
      statuses.nonInsurancePaidStatus = statuses.nonInsuranceArStatus === 'finalized' ? 'fully-paid' : 'unpaid';
    }

    const payer = arStage === AR_STAGE.nonInsurancePayer ? undefined : pick(PAYERS);
    const patientName = pick(PATIENTS);
    const serviceDate = today.minus({ days: Math.floor(random() * 150) });
    const cptCodes = pickSome(CPT_CODES, 1 + Math.floor(random() * 3));
    const hasDrug = cptCodes.some((code) => code.startsWith('J'));
    const claimBalance = adjudicated ? money(allowed - insurancePaid - patientPaid) : billed;

    return {
      id: `claim-${index + 1}`,
      type: random() < 0.9 ? 'professional' : 'institutional',
      statuses,
      patientName,
      payerName: payer?.name ?? '',
      payerId: payer?.payerId ?? '',
      nonInsurancePayerName: payer ? '' : pick(NON_INSURANCE_ORGS),
      planType: payer ? pick(PLAN_TYPES) : '',
      service: payer ? pick(SERVICES) : pick(['Occupational Medicine', 'Workers Comp']),
      serviceDate: serviceDate.toISODate() ?? '',
      createdDate: serviceDate.plus({ days: 1 + Math.floor(random() * 5) }).toISODate() ?? '',
      facility: pick(FACILITIES),
      renderingProvider: pick(RENDERING_PROVIDERS),
      billingProvider: pick(BILLING_PROVIDERS),
      orderingProvider: random() < 0.3 ? pick(ORDERING_PROVIDERS) : '',
      responsibleParty: random() < 0.8 ? patientName : pick(GUARDIANS),
      tags: pickSome(TAGS, pick([0, 0, 0, 1, 1, 2])),
      cptCodes,
      diagnosisCodes: pickSome(DIAGNOSIS_CODES, 1 + Math.floor(random() * 3)),
      modifiers: pickSome(COMMON_MODIFIERS, pick([0, 0, 1, 1, 2])),
      ndcCodes: hasDrug ? [pick(NDC_CODES)] : [],
      drugQuantities: hasDrug ? [pick([1, 2, 4, 10])] : [],
      billed,
      allowed,
      insurancePaid,
      patientResp,
      patientPaid,
      claimBalance,
      adjudicated,
    };
  });
}

export const MOCK_CLAIMS: MockClaim[] = buildMockClaims(140);

// Every status a claim carries, by label ("Submitted", "Unpaid", …), AR Stage aside.
const claimStatusLabels = (claim: MockClaim): string[] =>
  CLAIM_STATUS_FIELDS.filter((field) => field.group && claim.statuses[field.key]).map((field) =>
    formatClaimStatusValue(field, claim.statuses[field.key])
  );

function claimTexts(claim: MockClaim, filterId: FilterId): string[] {
  switch (filterId) {
    case 'payer':
      return claim.payerName ? [payerLabel({ name: claim.payerName, payerId: claim.payerId })] : [];
    case 'tags':
      return claim.tags;
    case 'arStage':
      return [formatClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY.arStage, claim.statuses.arStage)];
    case 'status':
      return claimStatusLabels(claim);
    case 'claimType':
      return [CLAIM_TYPE_LABELS[claim.type]];
    case 'insuranceType':
      return [claim.planType];
    case 'service':
      return [claim.service];
    case 'patient':
      return [claim.patientName];
    case 'nonInsuranceOrg':
      return [claim.nonInsurancePayerName];
    case 'renderingProvider':
      return [claim.renderingProvider];
    case 'billingProvider':
      return [claim.billingProvider];
    case 'facility':
      return [claim.facility];
    case 'responsibleParty':
      return [claim.responsibleParty];
    case 'cptCode':
      return claim.cptCodes;
    case 'diagnosisCode':
      return claim.diagnosisCodes;
    case 'modifier':
      return claim.modifiers;
    case 'orderingProvider':
      return [claim.orderingProvider];
    case 'ndcCode':
      return claim.ndcCodes;
    default:
      return [];
  }
}

function claimNumbers(claim: MockClaim, filterId: FilterId): number[] {
  switch (filterId) {
    case 'drugQuantity':
      return claim.drugQuantities;
    case 'billed':
      return [claim.billed];
    case 'allowed':
      return [claim.allowed];
    case 'insurancePaid':
      return [claim.insurancePaid];
    case 'patientPaid':
      return [claim.patientPaid];
    case 'patientResp':
      return claim.patientResp === null ? [] : [claim.patientResp];
    case 'claimBalance':
      return [claim.claimBalance];
    default:
      return [];
  }
}

const claimDate = (claim: MockClaim, filterId: FilterId): string =>
  filterId === 'createdDate' ? claim.createdDate : claim.serviceDate;

function matchesFilter(claim: MockClaim, { filterId, value }: ActiveFilter): boolean {
  if (!isFilterSet(value)) return true;
  const def = FILTER_DEFS[filterId];

  if (value.kind === 'selection') {
    const texts = claimTexts(claim, filterId)
      .filter(Boolean)
      .map((text) => text.toLowerCase());
    // Codes and fixed lists match whole entries; typed names also match part of one ("okafor").
    const exact = def.codes || !def.freeTyped;
    const has = (wanted: string): boolean => {
      const needle = wanted.toLowerCase();
      return texts.some((text) => (exact ? text === needle : text.includes(needle)));
    };
    if (value.condition === 'anyOf') return value.values.some(has);
    if (value.condition === 'allOf') return value.values.every(has);
    return !value.values.some(has);
  }

  if (value.kind === 'number') {
    const wanted = value.amount ?? 0;
    return claimNumbers(claim, filterId).some((actual) => {
      switch (value.condition) {
        case 'eq':
          return actual === wanted;
        case 'ne':
          return actual !== wanted;
        case 'lt':
          return actual < wanted;
        case 'lte':
          return actual <= wanted;
        case 'gt':
          return actual > wanted;
        default:
          return actual >= wanted;
      }
    });
  }

  const date = claimDate(claim, filterId);
  if (value.condition === 'on') return date === value.from;
  if (value.condition === 'before') return date < value.from;
  if (value.condition === 'after') return date > value.from;
  return date >= value.from && date <= value.to;
}

// The claims every set filter keeps: filters combine with AND, as chips on one bar read.
export function filterMockClaims(claims: MockClaim[], filters: ActiveFilter[], searchText: string): MockClaim[] {
  const query = searchText.trim().toLowerCase();
  return claims.filter(
    (claim) =>
      (!query ||
        claim.patientName.toLowerCase().includes(query) ||
        claim.renderingProvider.toLowerCase().includes(query)) &&
      filters.every((filter) => matchesFilter(claim, filter))
  );
}
