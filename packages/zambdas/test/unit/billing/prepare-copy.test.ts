import {
  Account,
  Coverage,
  DomainResource,
  Extension,
  Identifier,
  Location,
  Organization,
  Patient,
  Practitioner,
  Resource,
} from 'fhir/r4b';
import { describe, expect, it } from 'vitest';
import {
  BILLING_WORKING_COPY_TAG,
  clinicalFriendlyIdIdentifier,
  clinicalPatientIdentifier,
  CopyableBillingResource,
  copyBillingPatient,
  copySourceId,
  copySourceRef,
  prepareCopy,
  prepareWorkingCopy,
  SOURCE_FRIENDLY_PATIENT_ID_EXTENSION,
  SOURCE_IDENTIFIER_SYSTEM,
  WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM,
  workingCopySourceIdentifier,
} from '../../../src/billing/shared';

const ORIGINAL_ID = '11111111-1111-4111-8111-111111111111';

const extensionsOf = (r: DomainResource): Extension[] => r.extension ?? [];

// Everything prepareWorkingCopy is allowed to change: id, meta, extension, and the source id identifier.
const withoutCopyFields = (r: Resource): Record<string, unknown> => {
  const clone = structuredClone(r) as unknown as Record<string, unknown>;
  delete clone.id;
  delete clone.meta;
  delete clone.extension;
  const identifiers = ((clone.identifier as Identifier[] | undefined) ?? []).filter(
    (identifier) => identifier.system !== WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM
  );
  if (identifiers.length) clone.identifier = identifiers;
  else delete clone.identifier;
  return clone;
};

const sourceIdIdentifiersOf = (r: Resource): Identifier[] =>
  ((r as { identifier?: Identifier[] }).identifier ?? []).filter(
    (identifier) => identifier.system === WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM
  );

const cases: { resourceType: string; resource: CopyableBillingResource }[] = [
  {
    resourceType: 'Patient',
    resource: {
      resourceType: 'Patient',
      id: ORIGINAL_ID,
      name: [{ family: 'Doe', given: ['Jane'] }],
      birthDate: '1990-01-01',
    } as Patient,
  },
  {
    resourceType: 'Coverage',
    resource: {
      resourceType: 'Coverage',
      id: ORIGINAL_ID,
      status: 'active',
      subscriberId: 'SUB-1',
      beneficiary: { reference: 'Patient/p1' },
      payor: [{ reference: 'Organization/o1' }],
    } as Coverage,
  },
  {
    resourceType: 'Practitioner',
    resource: {
      resourceType: 'Practitioner',
      id: ORIGINAL_ID,
      name: [{ family: 'Smith', given: ['Sam'] }],
    } as Practitioner,
  },
  { resourceType: 'Location', resource: { resourceType: 'Location', id: ORIGINAL_ID, name: 'Clinic A' } as Location },
  {
    resourceType: 'Organization',
    resource: { resourceType: 'Organization', id: ORIGINAL_ID, name: 'Acme Labs' } as Organization,
  },
  {
    resourceType: 'Account',
    resource: {
      resourceType: 'Account',
      id: ORIGINAL_ID,
      subject: [{ reference: 'Patient/p1' }],
      type: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/account-type',
            code: 'PBILLACCT',
            display: 'patient billing account',
          },
        ],
      },
      coverage: [{ coverage: { reference: 'Coverage/c1' }, priority: 1 }],
      guarantor: [
        {
          party: {
            reference: '#accountGuarantorId',
            type: 'RelatedPerson',
          },
        },
      ],
      contained: [
        {
          resourceType: 'RelatedPerson',
          id: 'accountGuarantorId',
          name: [
            {
              given: ['abc'],
              family: 'def',
            },
          ],
          birthDate: '1988-10-17',
          gender: 'male',
          telecom: [
            {
              value: '+11231231234',
              system: 'phone',
            },
            {
              value: 'aaa@bb.com',
              system: 'email',
            },
          ],
          patient: {
            reference: 'Patient/p1',
          },
          address: [
            {
              city: 'abc',
              line: ['123 fff'],
              state: 'CT',
              postalCode: '12345',
            },
          ],
          relationship: [
            {
              coding: [
                {
                  system: 'http://hl7.org/fhir/ValueSet/relatedperson-relationshiptype',
                  code: 'spouse',
                  display: 'Spouse',
                },
              ],
            },
          ],
        },
      ],
    } as Account,
  },
];

describe('prepareWorkingCopy', () => {
  // The same contract must hold for every resource type it is called on.
  describe.each(cases)('for $resourceType', ({ resourceType, resource }) => {
    it('tags the copy as a billing working copy (so list views exclude it)', () => {
      // Only the working-copy tag is set explicitly; the workspace SDK client adds BILLING_RESOURCE_TAG on write.
      expect(prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID).meta?.tag).toEqual([BILLING_WORKING_COPY_TAG]);
    });

    it('drops the original id so create() makes a new resource', () => {
      expect(prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID).id).toBeUndefined();
    });

    it('links back to the original via a source identifier', () => {
      expect(extensionsOf(prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID))).toContainEqual({
        url: SOURCE_IDENTIFIER_SYSTEM,
        valueReference: { reference: `${resourceType}/${ORIGINAL_ID}` },
      });
    });

    it('preserves every other field unchanged', () => {
      expect(withoutCopyFields(prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID))).toEqual(
        withoutCopyFields(resource)
      );
    });

    it('does not mutate the original', () => {
      const before = structuredClone(resource);
      prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID);
      expect(resource).toEqual(before);
    });
  });

  describe('extension list handling', () => {
    const otherId = { url: 'https://example.org/external-id', valueString: 'EXT-1' };

    it('does not preserve existing non-source identifiers', () => {
      const patient: Patient = { resourceType: 'Patient', id: ORIGINAL_ID, extension: [{ ...otherId }] };
      expect(extensionsOf(prepareWorkingCopy<typeof patient>(patient, ORIGINAL_ID))).not.toContainEqual(otherId);
    });

    it('creates the identifier list when the original has none', () => {
      const coverage: Coverage = {
        resourceType: 'Coverage',
        id: ORIGINAL_ID,
        status: 'active',
        beneficiary: { reference: 'Patient/p1' },
        payor: [{ reference: 'Organization/o1' }],
      };
      expect(extensionsOf(prepareWorkingCopy<typeof coverage>(coverage, ORIGINAL_ID))).toEqual([
        { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: `Coverage/${ORIGINAL_ID}` } },
      ]);
    });

    it('replaces a stale source identifier instead of duplicating it', () => {
      const patient: Patient = {
        resourceType: 'Patient',
        id: ORIGINAL_ID,
        extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Patient/stale' } }, { ...otherId }],
      };
      const sources = extensionsOf(prepareWorkingCopy<typeof patient>(patient, ORIGINAL_ID)).filter(
        (i) => i.url === SOURCE_IDENTIFIER_SYSTEM
      );
      expect(sources).toEqual([
        { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: `Patient/${ORIGINAL_ID}` } },
      ]);
    });

    it('overwrites any pre-existing meta.tag', () => {
      const patient: Patient = {
        resourceType: 'Patient',
        id: ORIGINAL_ID,
        meta: { tag: [{ system: 'old', code: 'x' }] },
      };
      expect(prepareWorkingCopy(patient, ORIGINAL_ID).meta?.tag).not.toContainEqual({ system: 'old', code: 'x' });
    });
  });
});

// The providers and facility a claim points at carry their source's id as a searchable identifier.
describe('working copy source id identifier', () => {
  const npi = { system: 'http://hl7.org/fhir/sid/us-npi', value: '1234567893' };
  const indexedCases: CopyableBillingResource[] = [
    { resourceType: 'Practitioner', id: ORIGINAL_ID, identifier: [{ ...npi }] } as Practitioner,
    { resourceType: 'Organization', id: ORIGINAL_ID, identifier: [{ ...npi }] } as Organization,
    { resourceType: 'Location', id: ORIGINAL_ID, identifier: [{ ...npi }] } as Location,
  ];

  it.each(indexedCases)('is added to a $resourceType copy, keeping its other identifiers', (resource) => {
    const copy = prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID) as Practitioner;
    expect(copy.identifier).toEqual([npi, workingCopySourceIdentifier(ORIGINAL_ID)]);
  });

  it('creates the identifier list when the original has none', () => {
    const location: Location = { resourceType: 'Location', id: ORIGINAL_ID, name: 'Clinic A' };
    expect(prepareWorkingCopy<typeof location>(location, ORIGINAL_ID).identifier).toEqual([
      workingCopySourceIdentifier(ORIGINAL_ID),
    ]);
  });

  it("replaces the one a copy of a copy inherits with its own original's id", () => {
    const copy: Practitioner = {
      resourceType: 'Practitioner',
      id: 'copy-1',
      identifier: [{ ...npi }, workingCopySourceIdentifier(ORIGINAL_ID)],
    };
    expect(sourceIdIdentifiersOf(prepareWorkingCopy<typeof copy>(copy, 'copy-1'))).toEqual([
      workingCopySourceIdentifier('copy-1'),
    ]);
  });

  it('is left out for an original created in the same transaction (urn:uuid)', () => {
    const organization: Organization = { resourceType: 'Organization', name: 'Acme' };
    const copy = prepareWorkingCopy<typeof organization>(organization, 'urn:uuid:new-org');
    expect(copy.identifier).toBeUndefined();
  });

  it('is left out when there is no original id', () => {
    const practitioner: Practitioner = { resourceType: 'Practitioner', identifier: [{ ...npi }] };
    expect(prepareWorkingCopy<typeof practitioner>(practitioner).identifier).toEqual([npi]);
  });

  it.each(cases.filter(({ resourceType }) => !['Practitioner', 'Organization', 'Location'].includes(resourceType)))(
    'is not added to a $resourceType copy',
    ({ resource }) => {
      expect(sourceIdIdentifiersOf(prepareWorkingCopy<typeof resource>(resource, ORIGINAL_ID))).toEqual([]);
    }
  );
});

describe('prepareCopy', () => {
  describe.each(cases)('for $resourceType', ({ resourceType, resource }) => {
    it('does not tag the copy as a working copy', () => {
      // Only the working-copy tag is set explicitly; the workspace SDK client adds BILLING_RESOURCE_TAG on write.
      expect(prepareCopy<typeof resource>(resource, ORIGINAL_ID).meta?.tag).toBeUndefined();
    });

    it('drops the original id so create() makes a new resource', () => {
      expect(prepareCopy<typeof resource>(resource, ORIGINAL_ID).id).toBeUndefined();
    });

    it('links back to the original via a source identifier', () => {
      expect(extensionsOf(prepareCopy<typeof resource>(resource, ORIGINAL_ID))).toContainEqual({
        url: SOURCE_IDENTIFIER_SYSTEM,
        valueReference: { reference: `${resourceType}/${ORIGINAL_ID}` },
      });
    });

    it('preserves every other field unchanged', () => {
      expect(withoutCopyFields(prepareCopy<typeof resource>(resource, ORIGINAL_ID))).toEqual(
        withoutCopyFields(resource)
      );
    });

    it('does not mutate the original', () => {
      const before = structuredClone(resource);
      prepareCopy<typeof resource>(resource, ORIGINAL_ID);
      expect(resource).toEqual(before);
    });
  });
});

describe('copySourceRef / copySourceId', () => {
  const withSourceRef = (reference: string): Patient => ({
    resourceType: 'Patient',
    extension: [
      {
        url: SOURCE_IDENTIFIER_SYSTEM,
        valueReference: {
          reference,
        },
      },
    ],
  });

  it('returns the whole reference and the bare id of the resource copied from', () => {
    const patient = withSourceRef(`Patient/${ORIGINAL_ID}`);
    expect(copySourceRef(patient)).toBe(`Patient/${ORIGINAL_ID}`);
    expect(copySourceId(patient)).toBe(ORIGINAL_ID);
  });

  // The from-encounter path builds a claim working copy in the same transaction that creates its
  // main patient, so the reference is still an unresolved urn at copy time.
  it('leaves an unresolved urn reference intact', () => {
    expect(copySourceId(withSourceRef('urn:uuid:main-patient'))).toBe('urn:uuid:main-patient');
  });

  it('accepts a reference that is already a bare id', () => {
    expect(copySourceId(withSourceRef(ORIGINAL_ID))).toBe(ORIGINAL_ID);
  });

  it.each([
    [
      'a resource with no extensions',
      {
        resourceType: 'Patient',
      } as Patient,
    ],
    [
      'a resource with no source extension',
      {
        resourceType: 'Patient',
        extension: [],
      } as Patient,
    ],
    ['no resource at all', undefined],
  ])('resolves nothing for %s', (_label, resource) => {
    expect(copySourceRef(resource)).toBeUndefined();
    expect(copySourceId(resource)).toBeUndefined();
  });
});

// CopyableProperties.Patient omits identifier, so a plain copy drops the clinical ids a Patient
// carries. copyBillingPatient is how every billing Patient copy gets them back.
describe('copyBillingPatient', () => {
  const patient: Patient = {
    resourceType: 'Patient',
    id: ORIGINAL_ID,
    name: [
      {
        family: 'Doe',
        given: ['Jane'],
      },
    ],
    identifier: [clinicalPatientIdentifier('stale-clinical')],
  };

  it('indexes both clinical ids and records the friendly id as an extension', () => {
    const copy = copyBillingPatient({
      patient,
      clinicalId: 'clinical-1',
      clinicalFriendlyId: '1015',
    });

    expect(copy.identifier).toEqual([clinicalPatientIdentifier('clinical-1'), clinicalFriendlyIdIdentifier('1015')]);
    expect(extensionsOf(copy)).toContainEqual({
      url: SOURCE_FRIENDLY_PATIENT_ID_EXTENSION,
      valueString: '1015',
    });
  });

  it('indexes the clinical patient id alone when there is no friendly id', () => {
    expect(
      copyBillingPatient({
        patient,
        clinicalId: 'clinical-1',
      }).identifier
    ).toEqual([clinicalPatientIdentifier('clinical-1')]);
  });

  it('tags a working copy and still indexes the clinical ids', () => {
    const copy = copyBillingPatient({
      patient,
      workingCopy: true,
      clinicalId: 'clinical-1',
      clinicalFriendlyId: '1015',
    });

    expect(copy.meta?.tag).toEqual([BILLING_WORKING_COPY_TAG]);
    expect(copy.identifier).toEqual([clinicalPatientIdentifier('clinical-1'), clinicalFriendlyIdIdentifier('1015')]);
  });

  it('points the source extension at the resource it was copied from, not the clinical patient', () => {
    expect(
      extensionsOf(
        copyBillingPatient({
          patient,
          workingCopy: true,
          clinicalId: 'clinical-1',
        })
      )
    ).toContainEqual({
      url: SOURCE_IDENTIFIER_SYSTEM,
      valueReference: {
        reference: `Patient/${ORIGINAL_ID}`,
      },
    });
  });

  it('adds no identifiers when there are no clinical ids to index', () => {
    expect(copyBillingPatient({ patient }).identifier).toBeUndefined();
  });

  it('does not mutate the original', () => {
    const before = structuredClone(patient);
    copyBillingPatient({
      patient,
      clinicalId: 'clinical-1',
      clinicalFriendlyId: '1015',
    });
    expect(patient).toEqual(before);
  });
});
