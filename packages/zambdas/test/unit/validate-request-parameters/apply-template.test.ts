import { describe, expect, test } from 'vitest';
import { validateRequestParameters } from '../../../src/ehr/apply-template/validateRequestParameters';
import { createMockSecrets, createMockZambdaInput } from './helpers';

describe('apply-template - validateRequestParameters', () => {
  const validBody = {
    templateName: 'My Template',
    encounterId: '550e8400-e29b-41d4-a716-446655440000',
  };

  test('should return validated params with required fields only', () => {
    const input = createMockZambdaInput(validBody, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);

    expect(result.templateName).toBe('My Template');
    expect(result.encounterId).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(result.sectionActions).toBeUndefined();
    expect(result.secrets).toEqual(createMockSecrets());
    expect(result.userToken).toBe('test-token');
  });

  test('should accept and return an optional templateId', () => {
    const body = {
      ...validBody,
      templateId: '7b3f6c1e-2d4a-4b8e-9f0a-1c2d3e4f5a6b',
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);

    expect(result.templateId).toBe('7b3f6c1e-2d4a-4b8e-9f0a-1c2d3e4f5a6b');
  });

  test('should omit templateId when it is not provided', () => {
    const input = createMockZambdaInput(validBody, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);

    expect(result.templateId).toBeUndefined();
  });

  test('should throw when templateId is not a valid UUID', () => {
    const body = {
      ...validBody,
      templateId: 'not-a-uuid',
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should return validated params with sectionActions', () => {
    const body = {
      ...validBody,
      sectionActions: { hpi: 'overwrite', mdm: 'skip' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);

    expect(result.sectionActions).toEqual({ hpi: 'overwrite', mdm: 'skip' });
  });

  test('should accept append for sections that support it', () => {
    const body = {
      ...validBody,
      sectionActions: { hpi: 'append', diagnoses: 'append' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);

    expect(result.sectionActions).toEqual({ hpi: 'append', diagnoses: 'append' });
  });

  test('should throw when body is missing', () => {
    const input = createMockZambdaInput(null, { body: '', secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when templateName is missing', () => {
    const input = createMockZambdaInput(
      { encounterId: '550e8400-e29b-41d4-a716-446655440000' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when encounterId is missing', () => {
    const input = createMockZambdaInput({ templateName: 'My Template' }, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when both templateName and encounterId are missing', () => {
    const input = createMockZambdaInput({}, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when templateName is empty string', () => {
    const input = createMockZambdaInput(
      { templateName: '', encounterId: '550e8400-e29b-41d4-a716-446655440000' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when encounterId is empty string', () => {
    const input = createMockZambdaInput(
      { templateName: 'My Template', encounterId: '' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when templateName is whitespace only', () => {
    const input = createMockZambdaInput(
      { templateName: '   ', encounterId: '550e8400-e29b-41d4-a716-446655440000' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when encounterId is whitespace only', () => {
    const input = createMockZambdaInput(
      { templateName: 'My Template', encounterId: '   ' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when templateName is not a string', () => {
    const input = createMockZambdaInput(
      { templateName: 123, encounterId: '550e8400-e29b-41d4-a716-446655440000' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when encounterId is not a valid UUID', () => {
    const input = createMockZambdaInput(
      { templateName: 'My Template', encounterId: 'encounter-123' },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when encounterId is not a string', () => {
    const input = createMockZambdaInput(
      { templateName: 'My Template', encounterId: 123 },
      { secrets: createMockSecrets() }
    );
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when sectionActions contains an unknown section key', () => {
    const body = {
      ...validBody,
      sectionActions: { unknownSection: 'overwrite' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when sectionActions contains an invalid action value', () => {
    const body = {
      ...validBody,
      sectionActions: { hpi: 'invalidAction' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when append is used on a section that does not support it (examFindings)', () => {
    const body = {
      ...validBody,
      sectionActions: { examFindings: 'append' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when append is used on a section that does not support it (emCode)', () => {
    const body = {
      ...validBody,
      sectionActions: { emCode: 'append' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when sectionActions is not an object', () => {
    const body = {
      ...validBody,
      sectionActions: 'not-an-object',
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when sectionActions is an array', () => {
    const body = {
      ...validBody,
      sectionActions: ['hpi'],
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when secrets are missing', () => {
    const input = createMockZambdaInput(validBody);
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when Authorization header is missing', () => {
    const input = createMockZambdaInput(validBody, { secrets: createMockSecrets(), headers: {} });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should throw when overwrite is used on a section that does not support it (inHouseLabs)', () => {
    const body = {
      ...validBody,
      sectionActions: { inHouseLabs: 'overwrite' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    expect(() => validateRequestParameters(input)).toThrow();
  });

  test('should accept skip for inHouseLabs section', () => {
    const body = {
      ...validBody,
      sectionActions: { inHouseLabs: 'skip' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);
    expect(result.sectionActions).toEqual({ inHouseLabs: 'skip' });
  });

  test('should accept append for inHouseLabs section', () => {
    const body = {
      ...validBody,
      sectionActions: { inHouseLabs: 'append' },
    };
    const input = createMockZambdaInput(body, { secrets: createMockSecrets() });
    const result = validateRequestParameters(input);
    expect(result.sectionActions).toEqual({ inHouseLabs: 'append' });
  });
});
