import { describe, expect, it } from 'vitest';
import { allows } from '../../scripts/zambda-permissions/cli';

describe('allows', () => {
  const allowed = new Set(['FHIR:Search FHIR:*', 'FHIR:Read FHIR:Patient', 'Zambda:InvokeFunction Zambda:Function:*']);

  it('reads a resource ending in * as every resource it starts', () => {
    expect(allows(allowed, 'FHIR:Search FHIR:Encounter')).toBe(true);
    expect(allows(allowed, 'FHIR:Search FHIR:*')).toBe(true);
    expect(allows(allowed, 'Zambda:InvokeFunction Zambda:Function:send-fax')).toBe(true);
  });

  it('allows an action only where it is given', () => {
    expect(allows(allowed, 'FHIR:Read FHIR:Patient')).toBe(true);
    expect(allows(allowed, 'FHIR:Read FHIR:Encounter')).toBe(false);
    expect(allows(allowed, 'FHIR:Update FHIR:Patient')).toBe(false);
  });
});
