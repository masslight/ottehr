import { Claim } from 'fhir/r4b';
import { describe, expect, it } from 'vitest';
import {
  claimOtherProviderCareTeam,
  claimOtherProviderRole,
  setClaimOtherProviderCareTeam,
  setClaimRenderingProviderCareTeam,
} from '../../../src/billing/shared';

const baseClaim = (): Claim => {
  const claim: Claim = {
    resourceType: 'Claim',
    status: 'active',
    type: { coding: [] },
    use: 'claim',
    created: '2026-01-01',
    patient: { reference: 'Patient/p1' },
    provider: { reference: 'Organization/bp1' },
    priority: { coding: [] },
    insurance: [{ sequence: 1, focal: true, coverage: { reference: 'Coverage/c1' } }],
    item: [{ sequence: 1, productOrService: { coding: [{ code: '99213' }] } }],
  };
  setClaimRenderingProviderCareTeam(claim, { reference: 'Practitioner/r1', display: 'Dr. Render' });
  return claim;
};

describe('setClaimOtherProviderCareTeam', () => {
  it('appends the other provider after the rendering members without touching item sequences', () => {
    const claim = baseClaim();
    setClaimOtherProviderCareTeam(claim, {
      role: 'referring',
      provider: { reference: 'Practitioner/o1', display: 'Dr. Refer' },
    });

    const member = claimOtherProviderCareTeam(claim)!;
    expect(member.sequence).toBe(3);
    expect(member.provider.reference).toBe('Practitioner/o1');
    expect(claimOtherProviderRole(member)).toBe('referring');
    // Rendering members and the service line's careTeamSequence are untouched.
    expect(claim.careTeam?.filter((m) => m.sequence === 1 || m.sequence === 2)).toHaveLength(2);
    expect(claim.item?.[0].careTeamSequence).toEqual([1, 2]);
  });

  it('replaces the existing member in place, reusing its sequence', () => {
    const claim = baseClaim();
    setClaimOtherProviderCareTeam(claim, {
      role: 'referring',
      provider: { reference: 'Practitioner/o1', display: 'Dr. Refer' },
    });
    setClaimOtherProviderCareTeam(claim, {
      role: 'supervising',
      provider: { reference: 'Practitioner/o2', display: 'Dr. Super' },
    });

    const members = claim.careTeam!.filter((m) => claimOtherProviderRole(m));
    expect(members).toHaveLength(1);
    expect(members[0].sequence).toBe(3);
    expect(members[0].provider.reference).toBe('Practitioner/o2');
    expect(claimOtherProviderRole(members[0])).toBe('supervising');
  });

  it('removes the member on null, dropping careTeam entirely when it was the only member', () => {
    const claim = baseClaim();
    setClaimOtherProviderCareTeam(claim, {
      role: 'ordering',
      provider: { reference: 'Practitioner/o1' },
    });
    setClaimOtherProviderCareTeam(claim, null);
    expect(claimOtherProviderCareTeam(claim)).toBeUndefined();
    expect(claim.careTeam).toHaveLength(2);

    const bare: Claim = { ...baseClaim(), careTeam: undefined, item: undefined };
    setClaimOtherProviderCareTeam(bare, { role: 'ordering', provider: { reference: 'Practitioner/o1' } });
    expect(bare.careTeam).toHaveLength(1);
    setClaimOtherProviderCareTeam(bare, null);
    expect(bare.careTeam).toBeUndefined();
  });

  it('recognizes the X12 entity codes cms1500ToFhir writes', () => {
    const claim = baseClaim();
    claim.careTeam!.push({
      sequence: 5,
      provider: { reference: 'Practitioner/x1' },
      role: { coding: [{ code: 'DQ' }] },
    });
    expect(claimOtherProviderRole(claimOtherProviderCareTeam(claim))).toBe('supervising');
  });
});
