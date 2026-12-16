import referenceTargets from './fhir-reference-targets.json';

/**
 * What each reference search parameter may point at in FHIR R4B, keyed by `Source:search-param`; `'*'` is any
 * resource type. Generated from the specification's search-parameters.json.
 *
 * An `_include` or a chained search names a reference, not the type behind it, so this is what the analyzer grants
 * them on: search and read on every type the reference may point at, and on every resource type (`FHIR:*`) for a
 * reference that may point at anything. That is wider than what a project stores behind a reference, and it is kept
 * that way on purpose: a narrower list would be one more thing to keep up by hand.
 */
export const REFERENCE_TARGETS = referenceTargets.targets as Record<string, string[] | '*'>;
