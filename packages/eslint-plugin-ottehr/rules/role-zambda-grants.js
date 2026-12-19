// @ts-check
'use strict';

const { isObjectNode, property, resources, valueOf } = require('../lib/json-ast');

/**
 * Roles do not list the zambdas they may invoke: they declare a `zambdaAccess`, and generation grants
 * them every zambda whose own `access` admits it (see packages/spec/src/zambda-access.ts).
 *
 *   "STAFF": { "name": "Staff", "zambdaAccess": "staff", "accessPolicy": [...] }
 *
 * Reported in a `roles` spec file:
 *  - a `zambdaAccess` that is not one of the known levels;
 *  - an Allow on `Zambda:Function:*`, which lets the role invoke every zambda whatever each declares;
 *  - `Zambda:Function:<name>` resources in a role that declares `zambdaAccess`, where a hand-kept list
 *    would only drift from the generated one.
 *
 * A role without `zambdaAccess` may still name individual zambdas, for a deployment's own narrow role.
 */

/**
 * @typedef {'invalidLevel' | 'wildcard' | 'handWritten'} MessageId
 * @typedef {[{ levels: string[] }]} Options
 */

const LEVELS = ['staff', 'clinician', 'provider', 'administrator', 'patient', 'billingAdmin'];
const ZAMBDA_RESOURCE = 'Zambda:Function';

/** @type {import('@typescript-eslint/utils').TSESLint.RuleModule<MessageId, Options>} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'roles get their zambda grants from "zambdaAccess", not from a hand-written list',
    },
    schema: [
      {
        type: 'object',
        properties: {
          levels: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      invalidLevel: 'The "zambdaAccess" of role "{{role}}" is one of {{levels}}.',
      wildcard:
        'Role "{{role}}" may invoke every zambda through {{resource}}, whatever each zambda\'s "access" says. Set the role\'s "zambdaAccess" instead, and it is granted the zambdas that admit it.',
      handWritten:
        'Role "{{role}}" declares "zambdaAccess", so its zambdas are generated from each zambda\'s "access". Remove {{resource}} here, and set that zambda\'s "access" if the role should invoke it.',
    },
  },
  defaultOptions: [{ levels: LEVELS }],
  create(context) {
    const levels = context.options[0]?.levels ?? LEVELS;

    return {
      Program(program) {
        for (const { key: role, object } of resources(/** @type {any} */ (program), 'roles')) {
          const levelProperty = property(object, 'zambdaAccess');
          if (levelProperty) {
            const level = valueOf(levelProperty.value);
            if (typeof level !== 'string' || !levels.includes(level)) {
              context.report({
                node: /** @type {any} */ (levelProperty.value),
                messageId: 'invalidLevel',
                data: { role, levels: levels.join(', ') },
              });
            }
          }

          const policy = property(object, 'accessPolicy')?.value;
          if (policy?.type !== 'ArrayExpression') continue;
          for (const statement of policy.elements) {
            if (!isObjectNode(statement)) continue;
            const effect = property(statement, 'effect');
            if (effect && valueOf(effect.value) !== 'Allow') continue;
            const resource = property(statement, 'resource')?.value;
            const resourceNodes = resource?.type === 'ArrayExpression' ? resource.elements : [resource];
            for (const node of resourceNodes) {
              if (node?.type !== 'Literal' || typeof node.value !== 'string') continue;
              if (!node.value.startsWith(ZAMBDA_RESOURCE)) continue;
              const data = { role, resource: node.value };
              if (node.value.endsWith('*')) {
                context.report({ node: /** @type {any} */ (node), messageId: 'wildcard', data });
              } else if (levelProperty) {
                context.report({ node: /** @type {any} */ (node), messageId: 'handWritten', data });
              }
            }
          }
        }
      },
    };
  },
};
