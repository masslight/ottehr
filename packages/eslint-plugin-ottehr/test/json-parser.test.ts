import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseForESLint } from '../json-parser';

const require = createRequire(import.meta.url);
const { Linter } = require('eslint');

const code = ['{', '  "zambdas": {', '    "A": { "name": "a", "retries": -1 }', '  }', '}', ''].join('\n');

describe('json-parser', () => {
  it('reports positions in the file, not in the wrapped expression', () => {
    const { ast } = parseForESLint(code);
    const root = ast.body[0].expression;
    expect(root.range).toEqual([0, code.trimEnd().length]);
    expect(root.loc.start).toEqual({ line: 1, column: 0 });

    const zambdas = root.properties[0];
    expect(code.slice(...(zambdas.key.range as [number, number]))).toBe('"zambdas"');
    expect(zambdas.key.loc.start).toEqual({ line: 2, column: 2 });

    const name = zambdas.value.properties[0].value.properties[0];
    expect(code.slice(...(name.value.range as [number, number]))).toBe('"a"');
    expect(name.value.loc.start).toEqual({ line: 3, column: 19 });
  });

  it('keeps only the tokens the file has', () => {
    const { ast } = parseForESLint('{}');
    expect(ast.tokens.map((token: { value: string }) => token.value)).toEqual(['{', '}']);
    expect(ast.tokens[0].range).toEqual([0, 1]);
    expect(ast.range).toEqual([0, 2]);
  });

  it('parses a one-line file, where every position sits on the shifted line', () => {
    const { ast } = parseForESLint('{"zambdas":{}}');
    const key = ast.body[0].expression.properties[0].key;
    expect(key.loc.start).toEqual({ line: 1, column: 1 });
    expect(key.range).toEqual([1, 10]);
    // The property starts where its key does, and acorn gives the two one position object.
    expect(ast.body[0].expression.properties[0].loc.start).toEqual({ line: 1, column: 1 });
    expect(ast.body[0].range).toEqual([0, 14]);
    expect(ast.body[0].loc.start).toEqual({ line: 1, column: 0 });
  });

  it('lets ESLint report a file that is not JSON instead of crashing', () => {
    const linter = new Linter();
    linter.defineParser('json', { parseForESLint });
    const messages = linter.verify('{ "zambdas": ', { parser: 'json', rules: {} });
    expect(messages).toHaveLength(1);
    expect(messages[0].fatal).toBe(true);
  });
});
