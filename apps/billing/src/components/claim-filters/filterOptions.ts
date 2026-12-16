import Oystehr from '@oystehr/sdk';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import { ClaimFilterValue } from 'utils/lib/types/data/billing/claim-filters.schemas';
import {
  ALL_CLAIM_STATUS_OPTIONS_2,
  CLAIM_STATUS_FIELDS_BY_KEY,
  formatAntCaseString,
} from 'utils/lib/types/data/billing/claim-status';
import {
  searchBillingDiagnosisCodes,
  searchBillingNonInsuranceOrgs,
  searchBillingPatients,
  searchBillingProcedureCodes,
  searchBillingProviders,
  searchBillingServiceFacilities,
  searchBillingServices,
  searchBillingTags,
} from '../../api/api';
import { searchPayerOptions } from '../PayerSelect';
import { FilterField } from './filterCatalog';

// The values each Selection filter suggests.

export interface FilterOption {
  value: ClaimFilterValue;
  // How the list shows it, when that says more than the value's label ("99213 — Office visit").
  text: string;
}

// What tells two chosen values apart: the id the claim search matches, or the text it matches when the
// value has no id.
export const filterValueKey = (value: ClaimFilterValue): string => value.id ?? value.label;

const option = (id: string, label: string, text = label): FilterOption => ({ value: { id, label }, text });
// Codes are their own labels, so a chip stays short.
const codeOption = ({ code, display }: { code: string; display: string }): FilterOption =>
  option(code, code, `${code} — ${display}`);

// Providers and facilities are matched by the name on the claim, not by id, so two with one name are
// one option.
const nameOptions = (names: string[]): FilterOption[] =>
  [...new Set(names.map((name) => name.trim()).filter(Boolean))].map((name) => ({
    value: { label: name },
    text: name,
  }));

const COMMON_MODIFIERS = '24 25 26 50 59 76 77 91 95 GT LT RT TC XE XS'.split(' ');

const FIXED_OPTIONS: Partial<Record<FilterField, FilterOption[]>> = {
  arStage: CLAIM_STATUS_FIELDS_BY_KEY.arStage.options.map((o) => option(o.code, o.label)),
  status: ALL_CLAIM_STATUS_OPTIONS_2.map((o) => option(o.code, o.label)),
  claimType: [option('professional', 'Professional'), option('institutional', 'Institutional')],
  insuranceType: VALUE_SETS.insuranceTypeOptions.map((o) => option(o.candidCode, o.label)),
  modifier: COMMON_MODIFIERS.map((code) => option(code, code)),
};

export const fixedFilterOptions = (field: FilterField): FilterOption[] => FIXED_OPTIONS[field] ?? [];

// What a chosen value is called. Views kept before labels were have a code in its place, so the fixed
// lists and services are named from the code.
export function filterValueLabel(field: FilterField, value: ClaimFilterValue): string {
  if (field === 'service') return formatAntCaseString(value.id ?? value.label);
  return FIXED_OPTIONS[field]?.find((o) => o.value.id === value.id)?.value.label ?? value.label;
}

// The label as the option list shows it, for a chosen value that isn't among the options.
export const filterValueText = (field: FilterField, value: ClaimFilterValue): string =>
  field === 'payer' && value.id && value.id !== value.label
    ? `${value.label} (${value.id})`
    : filterValueLabel(field, value);

// The terminology searches need something to search by.
export const CODE_SEARCH_MIN_LENGTH = 2;

const byName = (query: string): { name?: string } => (query ? { name: query } : {});

type OptionLoader = (oystehr: Oystehr, query: string) => Promise<FilterOption[]>;

const searchProviders =
  (providerType: 'rendering' | 'billing'): OptionLoader =>
  async (oystehr, query) => {
    const { providers } = await searchBillingProviders(oystehr, { providerType, ...byName(query) });
    return nameOptions((providers ?? []).map((provider) => provider.name));
  };

const searchCodes =
  (search: typeof searchBillingProcedureCodes): OptionLoader =>
  async (oystehr, query) =>
    query.length < CODE_SEARCH_MIN_LENGTH ? [] : ((await search(oystehr, { query })).codes ?? []).map(codeOption);

// The filters whose options are loaded: the whole list for the 'loaded' ones (called with no query),
// what matches the query for the 'searched' ones.
export const FILTER_OPTION_LOADERS: Partial<Record<FilterField, OptionLoader>> = {
  tag: async (oystehr) => ((await searchBillingTags(oystehr)).tags ?? []).map(({ name }) => option(name, name)),
  service: async (oystehr) =>
    ((await searchBillingServices(oystehr, {})).services ?? []).map(({ name }) =>
      option(name, formatAntCaseString(name))
    ),
  // The claim search takes the payer id, not the payer Organization's.
  payer: async (oystehr, query) =>
    (await searchPayerOptions(oystehr, query)).flatMap(({ name, payerId }) =>
      payerId ? [option(payerId, name || payerId, name ? `${name} (${payerId})` : payerId)] : []
    ),
  patient: async (oystehr, query) =>
    ((await searchBillingPatients(oystehr, byName(query))).patients ?? []).flatMap((patient) =>
      // Only the id and name: the chosen values are kept in browser storage.
      patient.id ? [option(patient.id, patient.name || `${patient.firstName} ${patient.lastName}`)] : []
    ),
  nonInsuranceOrg: async (oystehr, query) =>
    ((await searchBillingNonInsuranceOrgs(oystehr, byName(query))).organizations ?? []).map(({ id, name }) =>
      option(id, name)
    ),
  renderingProvider: searchProviders('rendering'),
  billingProvider: searchProviders('billing'),
  facility: async (oystehr, query) =>
    nameOptions(
      ((await searchBillingServiceFacilities(oystehr, byName(query))).facilities ?? []).map((facility) => facility.name)
    ),
  cptCode: searchCodes(searchBillingProcedureCodes),
  diagnosisCode: searchCodes(searchBillingDiagnosisCodes),
};
