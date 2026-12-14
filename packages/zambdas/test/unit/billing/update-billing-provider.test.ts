import Oystehr from '@oystehr/sdk';
import { Organization, Practitioner, Provenance, ProvenanceAgent } from 'fhir/r4b';
import { FHIR_IDENTIFIER_CODE_STATE_LICENSE } from 'utils/lib/fhir/constants';
import { CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE } from 'utils/lib/helpers/rcm/constants';
import { DEFAULT_BILLING_PROVIDER_EXTENSION_URL } from 'utils/lib/types/data/billing/billing.constants';
import { CLAIM_PROVENANCE_DIFF_EXTENSION_URL, ClaimFieldChange } from 'utils/lib/types/data/billing/claim-history';
import { BILLING_PROVIDER_NO_DISABLE_DEFAULT, BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { BILLING_WORKING_COPY_TAG, getProviderLicense, LICENSE_TAG } from '../../../src/billing/shared';
import { performEffect } from '../../../src/billing/update-billing-provider';

const CLAIM_ID = '22222222-2222-4222-8222-222222222222';
const agent: ProvenanceAgent = { who: { reference: 'Practitioner/test-user' } };

const provider: Practitioner = {
  resourceType: 'Practitioner',
  id: 'prov-1',
  meta: { versionId: '3' },
  name: [{ given: ['John'], family: 'Smith' }],
};

const org: Organization = {
  resourceType: 'Organization',
  id: 'org-prov-1',
  meta: { versionId: '3' },
  name: 'NADIR',
};

function makeOystehr(
  existing: Practitioner | Organization = provider,
  ...others: (Practitioner | Organization)[]
): {
  oystehr: Oystehr;
  search: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  transaction: ReturnType<typeof vi.fn>;
} {
  const search = vi
    .fn()
    .mockResolvedValue({ unbundle: () => [structuredClone(existing), ...others.map((p) => structuredClone(p))] });
  const update = vi.fn().mockImplementation((resource: Practitioner | Organization) => Promise.resolve(resource));
  const transaction = vi.fn().mockResolvedValue({ entry: [] });
  const oystehr = { fhir: { search, update, transaction } } as unknown as Oystehr;
  return { oystehr, search, update, transaction };
}

const parseChanges = (provenance: Provenance): ClaimFieldChange[] =>
  JSON.parse(provenance.extension!.find((e) => e.url === CLAIM_PROVENANCE_DIFF_EXTENSION_URL)!.valueString!);

describe('update-billing-provider', () => {
  describe('individual', () => {
    it('writes the update and its claim-history Provenance in one transaction when claim-scoped', async () => {
      const { oystehr, update, transaction } = makeOystehr();

      const result = await performEffect(
        oystehr,
        {
          kind: 'individual',
          providerId: 'prov-1',
          claimId: CLAIM_ID,
          firstName: 'John',
          lastName: 'Jones',
          roles: ['rendering'],
          npi: '1234567893',
          isDefaultBillingProvider: false,
          secrets: {},
        },
        agent
      );

      expect(result).toEqual({ id: 'prov-1' });
      expect(update).not.toHaveBeenCalled();
      expect(transaction).toHaveBeenCalledTimes(1);
      const requests = transaction.mock.calls[0][0].requests;
      expect(requests.map((r: { method: string }) => r.method)).toEqual(['PUT', 'POST']);
      expect(requests[0].url).toBe('Practitioner/prov-1');
      const provenance = requests[1].resource as Provenance;
      expect(provenance.target).toEqual([{ reference: 'Practitioner/prov-1' }, { reference: `Claim/${CLAIM_ID}` }]);
      expect(provenance.agent?.[0]).toEqual(agent);
      const changes = parseChanges(provenance);
      expect(changes).toContainEqual({
        field: 'name',
        label: 'Name',
        previousValue: 'Smith, John',
        newValue: 'Jones, John',
      });
      expect(changes).toContainEqual({ field: 'npi', label: 'NPI', previousValue: null, newValue: '1234567893' });
    });

    it('keeps the plain update (no Provenance) when no claimId is given', async () => {
      const { oystehr, update, transaction } = makeOystehr();

      const result = await performEffect(
        oystehr,
        {
          kind: 'individual',
          providerId: 'prov-1',
          firstName: 'John',
          lastName: 'Jones',
          roles: ['rendering'],
          isDefaultBillingProvider: false,
          secrets: {},
        },
        undefined
      );

      expect(result).toEqual({ id: 'prov-1' });
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('stores the license type as a tag and type + number + state as an SL identifier', async () => {
      const stateLicenseType = {
        coding: [{ system: CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE, code: FHIR_IDENTIFIER_CODE_STATE_LICENSE }],
      };
      const existing: Practitioner = {
        ...provider,
        meta: { tag: [{ system: LICENSE_TAG, code: 'NP' }] },
        identifier: [{ type: stateLicenseType, value: 'NPOLD1NY' }],
      };
      const { oystehr, update } = makeOystehr(existing);

      await performEffect(oystehr, {
        kind: 'individual',
        providerId: 'prov-1',
        firstName: 'John',
        lastName: 'Smith',
        roles: ['rendering'],
        license: { type: 'MD', number: 'A12345', state: 'CA' },
        isDefaultBillingProvider: false,
        secrets: {},
      });

      const saved = update.mock.calls[0][0] as Practitioner;
      expect(saved.identifier).toEqual([{ type: stateLicenseType, value: 'MDA12345CA' }]);
      expect(saved.meta?.tag?.filter((t) => t.system === LICENSE_TAG)).toEqual([{ system: LICENSE_TAG, code: 'MD' }]);
      expect(getProviderLicense(saved)).toEqual({ type: 'MD', number: 'A12345', state: 'CA' });
    });

    it('cannot update from default to non-default', async () => {
      const { oystehr, update, transaction } = makeOystehr({
        ...provider,
        extension: [{ url: DEFAULT_BILLING_PROVIDER_EXTENSION_URL, valueBoolean: true }],
      });

      await expect(async () =>
        performEffect(
          oystehr,
          {
            kind: 'individual',
            providerId: 'prov-1',
            firstName: 'John',
            lastName: 'Jones',
            roles: ['rendering'],
            isDefaultBillingProvider: false,
            secrets: {},
          },
          undefined
        )
      ).rejects.toThrow(BILLING_PROVIDER_NO_DISABLE_DEFAULT);
      expect(update).toHaveBeenCalledTimes(0);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('cannot update working copy to default', async () => {
      const { oystehr, update, transaction } = makeOystehr({
        ...provider,
        meta: {
          tag: [BILLING_WORKING_COPY_TAG],
        },
      });

      await expect(async () =>
        performEffect(
          oystehr,
          {
            kind: 'individual',
            providerId: 'prov-1',
            firstName: 'John',
            lastName: 'Jones',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).rejects.toThrow(BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT);
      expect(update).toHaveBeenCalledTimes(0);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('update from non-default to default', async () => {
      const { oystehr, search, update, transaction } = makeOystehr({
        ...provider,
        extension: [{ url: 'some-other-url', valueString: 'value' }],
      });

      await expect(
        performEffect(
          oystehr,
          {
            kind: 'individual',
            providerId: 'prov-1',
            firstName: 'John',
            lastName: 'Jones',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).resolves.toEqual({ id: 'prov-1' });
      expect(search).toHaveBeenCalledTimes(3);
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledTimes(0);
      const saved = update.mock.calls[0][0] as Practitioner;
      expect(saved.extension).toHaveLength(2);
    });

    it('update from non-default to default, updating others', async () => {
      const { oystehr, search, update, transaction } = makeOystehr(
        {
          ...provider,
        },
        {
          ...provider,
          id: 'prov-2',
          extension: [{ url: DEFAULT_BILLING_PROVIDER_EXTENSION_URL, valueBoolean: true }],
        }
      );

      await expect(
        performEffect(
          oystehr,
          {
            kind: 'individual',
            providerId: 'prov-1',
            firstName: 'John',
            lastName: 'Jones',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).resolves.toEqual({ id: 'prov-1' });
      expect(search).toHaveBeenCalledTimes(3);
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('organization', () => {
    it('writes the update and its claim-history Provenance in one transaction when claim-scoped', async () => {
      const { oystehr, update, transaction } = makeOystehr(org);

      const result = await performEffect(
        oystehr,
        {
          kind: 'organization',
          providerId: 'org-prov-1',
          claimId: CLAIM_ID,
          name: 'ACME',
          roles: ['rendering'],
          npi: '1234567893',
          isDefaultBillingProvider: false,
          secrets: {},
        },
        agent
      );

      expect(result).toEqual({ id: 'org-prov-1' });
      expect(update).not.toHaveBeenCalled();
      expect(transaction).toHaveBeenCalledTimes(1);
      const requests = transaction.mock.calls[0][0].requests;
      expect(requests.map((r: { method: string }) => r.method)).toEqual(['PUT', 'POST']);
      expect(requests[0].url).toBe('Organization/org-prov-1');
      const provenance = requests[1].resource as Provenance;
      expect(provenance.target).toEqual([{ reference: 'Organization/org-prov-1' }, { reference: `Claim/${CLAIM_ID}` }]);
      expect(provenance.agent?.[0]).toEqual(agent);
      const changes = parseChanges(provenance);
      expect(changes).toContainEqual({
        field: 'name',
        label: 'Name',
        previousValue: 'NADIR',
        newValue: 'ACME',
      });
      expect(changes).toContainEqual({ field: 'npi', label: 'NPI', previousValue: null, newValue: '1234567893' });
    });

    it('keeps the plain update (no Provenance) when no claimId is given', async () => {
      const { oystehr, update, transaction } = makeOystehr(org);

      const result = await performEffect(
        oystehr,
        {
          kind: 'organization',
          providerId: 'org-prov-1',
          name: 'ACME',
          roles: ['rendering'],
          isDefaultBillingProvider: false,
          secrets: {},
        },
        undefined
      );

      expect(result).toEqual({ id: 'org-prov-1' });
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('cannot update from default to non-default', async () => {
      const { oystehr, update, transaction } = makeOystehr({
        ...org,
        extension: [{ url: DEFAULT_BILLING_PROVIDER_EXTENSION_URL, valueBoolean: true }],
      });

      await expect(async () =>
        performEffect(
          oystehr,
          {
            kind: 'organization',
            providerId: 'org-prov-1',
            name: 'ACME',
            roles: ['rendering'],
            isDefaultBillingProvider: false,
            secrets: {},
          },
          undefined
        )
      ).rejects.toThrow(BILLING_PROVIDER_NO_DISABLE_DEFAULT);
      expect(update).toHaveBeenCalledTimes(0);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('cannot update working copy to default', async () => {
      const { oystehr, update, transaction } = makeOystehr({
        ...org,
        meta: {
          tag: [BILLING_WORKING_COPY_TAG],
        },
      });

      await expect(async () =>
        performEffect(
          oystehr,
          {
            kind: 'organization',
            providerId: 'org-prov-1',
            name: 'ACME',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).rejects.toThrow(BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT);
      expect(update).toHaveBeenCalledTimes(0);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('update from non-default to default', async () => {
      const { oystehr, search, update, transaction } = makeOystehr({
        ...org,
        extension: [{ url: 'some-other-url', valueString: 'value' }],
      });

      await expect(
        performEffect(
          oystehr,
          {
            kind: 'organization',
            providerId: 'org-prov-1',
            name: 'ACME',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).resolves.toEqual({ id: 'org-prov-1' });
      expect(search).toHaveBeenCalledTimes(3);
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledTimes(0);
      const saved = update.mock.calls[0][0] as Practitioner;
      expect(saved.extension).toHaveLength(2);
    });

    it('update from non-default to default, updating others', async () => {
      const { oystehr, search, update, transaction } = makeOystehr(
        {
          ...org,
        },
        {
          ...org,
          id: 'org-prov-2',
          extension: [{ url: DEFAULT_BILLING_PROVIDER_EXTENSION_URL, valueBoolean: true }],
        }
      );

      await expect(
        performEffect(
          oystehr,
          {
            kind: 'organization',
            providerId: 'org-prov-1',
            name: 'ACME',
            roles: ['rendering'],
            isDefaultBillingProvider: true,
            secrets: {},
          },
          undefined
        )
      ).resolves.toEqual({ id: 'org-prov-1' });
      expect(search).toHaveBeenCalledTimes(3);
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledTimes(1);
    });
  });
});
