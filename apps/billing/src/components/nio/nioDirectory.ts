import Oystehr from '@oystehr/sdk';
import { EXAMPLE_TPAS } from 'utils/lib/types/data/billing/example-tpas';
import {
  SearchNonInsuranceOrgsInput,
  UpdateNonInsuranceOrgInput,
} from 'utils/lib/types/data/billing/non-insurance-org.schemas';
import {
  NonInsuranceOrganizationItem,
  SearchNonInsuranceOrgsResponse,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import {
  deleteBillingNonInsuranceOrg,
  searchBillingNonInsuranceOrgs,
  updateBillingNonInsuranceOrg,
} from '../../api/api';
import { HORNS_AND_HOOVES } from './example/hornsAndHooves';

// Prototype-only: the organization directory plus the example organizations. Changes to an example live in
// memory and never reach the backend. Claim screens and rules keep using the API directly, so an
// example can't end up on a real claim.
const EXAMPLES: NonInsuranceOrganizationItem[] = [HORNS_AND_HOOVES, ...EXAMPLE_TPAS];
let examples = EXAMPLES;

const isExample = (nioId: string): boolean => EXAMPLES.some((example) => example.id === nioId);

export async function searchNioDirectory(
  oystehr: Oystehr,
  input: SearchNonInsuranceOrgsInput
): Promise<SearchNonInsuranceOrgsResponse> {
  const { nioId, name, offset = 0, employer, tpa } = input;
  if (nioId && isExample(nioId)) {
    const organizations = examples.filter((example) => example.id === nioId);
    return { organizations, total: organizations.length, offset: 0, pageSize: 1 };
  }
  const stored = await searchBillingNonInsuranceOrgs(oystehr, input);
  if (nioId || employer) return stored;
  const matches = examples.filter(
    (example) =>
      (!tpa || example.organizationType === 'tpa') && example.name.toLowerCase().includes((name ?? '').toLowerCase())
  );
  return {
    ...stored,
    organizations: [...(offset === 0 ? matches : []), ...(stored.organizations ?? [])],
    total: (stored.total ?? 0) + matches.length,
  };
}

export async function updateNio(oystehr: Oystehr, input: UpdateNonInsuranceOrgInput): Promise<void> {
  if (!isExample(input.nioId)) {
    await updateBillingNonInsuranceOrg(oystehr, input);
    return;
  }
  const { nioId, covers = [], contacts = [], ...rest } = input;
  const previousPayer = examples
    .find((example) => example.id === nioId)
    ?.covers.flatMap((coverage) => (coverage.category === 'workers-comp' && coverage.payer ? [coverage.payer] : []))[0];
  const updated: NonInsuranceOrganizationItem = {
    ...rest,
    id: nioId,
    active: true,
    contacts,
    covers: covers.map((coverage) =>
      coverage.category === 'workers-comp'
        ? {
            ...coverage,
            payer:
              coverage.payerId && coverage.payerId !== previousPayer?.id
                ? { id: coverage.payerId, name: '', payerId: coverage.payerId }
                : previousPayer,
          }
        : coverage
    ),
  };
  examples = examples.map((example) => (example.id === nioId ? updated : example));
}

export async function deleteNio(oystehr: Oystehr, nioId: string): Promise<void> {
  if (isExample(nioId)) {
    examples = examples.filter((example) => example.id !== nioId);
    return;
  }
  await deleteBillingNonInsuranceOrg(oystehr, { nioId });
}
