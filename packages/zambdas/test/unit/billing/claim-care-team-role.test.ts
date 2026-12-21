import { Claim } from 'fhir/r4b';
import { CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE } from 'utils/lib/helpers/rcm/constants';
import { describe, expect, it } from 'vitest';
import { referringCareTeamMember } from '../../../src/billing/get-billing-claim-cms1500/helpers';
import { setClaimCareTeamRoleProvider } from '../../../src/billing/shared';

const roleMember = (sequence: number, code: string, reference: string): NonNullable<Claim['careTeam']>[number] => ({
  sequence,
  provider: { reference },
  role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code }] },
});

const claimWithReferringAndSupervising = (): Claim =>
  ({
    resourceType: 'Claim',
    careTeam: [
      roleMember(1, '82', 'Practitioner/rendering'),
      roleMember(2, '71', 'Practitioner/rendering'),
      roleMember(3, 'DN', 'Practitioner/referring-old'),
      roleMember(4, 'DQ', 'Practitioner/supervising'),
    ],
    item: [{ sequence: 1, careTeamSequence: [1, 3] }],
  }) as Claim;

describe('setClaimCareTeamRoleProvider', () => {
  it('replaces a role provider in place, keeping its sequence and the CMS-1500 item 17 member', () => {
    const claim = claimWithReferringAndSupervising();

    setClaimCareTeamRoleProvider(claim, 'referring', { reference: 'Practitioner/referring-new' });

    expect(claim.careTeam?.map((member) => member.sequence)).toEqual([1, 2, 3, 4]);
    expect(claim.careTeam?.[2]?.provider.reference).toBe('Practitioner/referring-new');
    expect(claim.careTeam?.[2]?.role?.coding?.[0]?.code).toBe('DN');
    expect(referringCareTeamMember(claim)?.provider.reference).toBe('Practitioner/referring-new');
    expect(claim.item?.[0]?.careTeamSequence).toEqual([1, 3]);
  });

  it('clears a role and drops service-line references to its sequence', () => {
    const claim = claimWithReferringAndSupervising();

    setClaimCareTeamRoleProvider(claim, 'referring', undefined);

    expect(claim.careTeam?.map((member) => member.sequence)).toEqual([1, 2, 4]);
    expect(claim.item?.[0]?.careTeamSequence).toEqual([1]);
    expect(referringCareTeamMember(claim)?.provider.reference).toBe('Practitioner/supervising');
  });

  it('appends a new role member after the highest existing sequence', () => {
    const claim = claimWithReferringAndSupervising();

    setClaimCareTeamRoleProvider(claim, 'ordering', { reference: 'Practitioner/ordering' });

    const added = claim.careTeam?.at(-1);
    expect(added?.sequence).toBe(5);
    expect(added?.role?.coding?.[0]?.code).toBe('DK');
    expect(referringCareTeamMember(claim)?.provider.reference).toBe('Practitioner/referring-old');
  });
});
