// @ts-check
'use strict';

/**
 * Reading a JSON spec file through its ESTree, as json-parser.js produces it.
 *
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').Property} Property
 * @typedef {import('estree').ObjectExpression} ObjectExpression
 */

/**
 * @param {Node | null | undefined} node
 * @returns {node is ObjectExpression}
 */
const isObjectNode = (node) => node?.type === 'ObjectExpression';

/**
 * The object's properties, keyed as JSON keys them.
 * @param {ObjectExpression} object
 * @returns {{ key: string, property: Property }[]}
 */
const entries = (object) =>
  object.properties.flatMap((property) => {
    if (property.type !== 'Property') return [];
    const key =
      property.key.type === 'Literal'
        ? String(property.key.value)
        : property.key.type === 'Identifier'
        ? property.key.name
        : null;
    return key === null ? [] : [{ key, property }];
  });

/**
 * @param {ObjectExpression} object
 * @param {string} key
 * @returns {Property | undefined}
 */
const property = (object, key) => entries(object).find((entry) => entry.key === key)?.property;

/**
 * The value a JSON node spells.
 * @param {Node} node
 * @returns {unknown}
 */
const valueOf = (node) => {
  switch (node.type) {
    case 'Literal':
      return node.value;
    case 'ArrayExpression':
      return node.elements.map((element) =>
        element && element.type !== 'SpreadElement' ? valueOf(element) : undefined
      );
    case 'ObjectExpression':
      return Object.fromEntries(entries(node).map((entry) => [entry.key, valueOf(entry.property.value)]));
    case 'UnaryExpression':
      return node.operator === '-' ? -Number(valueOf(node.argument)) : undefined;
    default:
      return undefined;
  }
};

/**
 * The resources a spec file declares under a top-level key such as `zambdas` or `roles`.
 * @param {import('estree').Program} program
 * @param {string} resourceType
 * @returns {{ key: string, property: Property, object: ObjectExpression }[]}
 */
const resources = (program, resourceType) => {
  const statement = program.body[0];
  const root = statement?.type === 'ExpressionStatement' ? statement.expression : null;
  if (!isObjectNode(root)) return [];
  const declared = property(root, resourceType)?.value;
  if (!isObjectNode(declared)) return [];
  return entries(declared).flatMap((entry) => {
    const object = entry.property.value;
    return isObjectNode(object) ? [{ ...entry, object }] : [];
  });
};

module.exports = { isObjectNode, entries, property, valueOf, resources };
