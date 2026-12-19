// @ts-check
'use strict';

// ESLint's own parser, resolved from ESLint so this package needs no dependency of its own on it.
const espree = require(require.resolve('espree', { paths: [require.resolve('eslint')] }));

/**
 * Lets ESLint read a JSON spec file, so the rules that check `config/` report on the line at fault.
 *
 * A JSON document is a JavaScript expression, so it parses as one once wrapped in parentheses. The
 * wrapping shifts every position by the opening parenthesis; `unshift` moves them back, which keeps
 * reports and editor squiggles on the right character.
 */

/**
 * Shifts every position under `node` one column back. Acorn shares a position object between a node and
 * the first child that starts with it, so each is moved once, however often it is reached.
 *
 * @param {any} node
 * @param {WeakSet<object>} moved
 */
const unshift = (node, moved) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) unshift(item, moved);
    return;
  }
  if (typeof node.start === 'number') node.start -= 1;
  if (typeof node.end === 'number') node.end -= 1;
  if (Array.isArray(node.range)) node.range = [node.range[0] - 1, node.range[1] - 1];
  for (const position of node.loc ? [node.loc.start, node.loc.end] : []) {
    // Only the first line is shifted: the parenthesis sits on it.
    if (position && position.line === 1 && !moved.has(position)) {
      moved.add(position);
      position.column -= 1;
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'loc' && key !== 'range') unshift(value, moved);
  }
};

/**
 * @param {string} code
 * @returns {{ ast: any }}
 */
function parseForESLint(code) {
  const ast = /** @type {any} */ (
    espree.parse(`(${code}\n)`, { ecmaVersion: 2022, range: true, loc: true, tokens: true, comment: true })
  );
  // The parentheses are ours, not the file's.
  ast.tokens = ast.tokens.slice(1, -1);
  const moved = new WeakSet();
  unshift(ast.body, moved);
  unshift(ast.tokens, moved);
  unshift(ast.comments, moved);
  // The statement spanned the parentheses; it is the document, no more.
  const [statement] = ast.body;
  const { expression } = statement;
  statement.start = expression.start;
  statement.end = expression.end;
  statement.range = [...expression.range];
  statement.loc = { start: { ...expression.loc.start }, end: { ...expression.loc.end } };

  const lines = code.split('\n');
  ast.start = 0;
  ast.end = code.length;
  ast.range = [0, code.length];
  ast.loc = { start: { line: 1, column: 0 }, end: { line: lines.length, column: lines[lines.length - 1].length } };
  return { ast };
}

module.exports = { parseForESLint };
