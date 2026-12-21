import Oystehr from '@oystehr/sdk';
import { describe, expect, it } from 'vitest';
import { isRefusedByOystehr } from '../../src/shared/sdk-error';

describe('isRefusedByOystehr', () => {
  it('is true for an SDK error that carries the HTTP status of the answer', () => {
    // The body's own code and the HTTP status differ; the status is what callers read.
    const error = new Oystehr.OystehrSdkError({ message: 'Not found', code: 4014, statusCode: 404 });

    expect(isRefusedByOystehr(error)).toBe(true);
    if (isRefusedByOystehr(error)) expect(error.statusCode).toBe(404);
  });

  it('is true for a FHIR error that carries one', () => {
    const outcome = { resourceType: 'OperationOutcome' as const, issue: [] };

    expect(isRefusedByOystehr(new Oystehr.OystehrFHIRError({ error: outcome, code: 412, statusCode: 412 }))).toBe(true);
  });

  it('is false for an SDK error with no HTTP status: the request got no answer', () => {
    expect(isRefusedByOystehr(new Oystehr.OystehrSdkError({ message: 'fetch failed', code: 500 }))).toBe(false);
  });

  it.each([
    ['another kind of error', new Error('boom')],
    [
      'an object that only looks like one',
      { name: 'OystehrSdkError', message: 'Not found', code: 404, statusCode: 404 },
    ],
    ['nothing', undefined],
  ])('is false for %s', (_what, error) => {
    expect(isRefusedByOystehr(error)).toBe(false);
  });
});
