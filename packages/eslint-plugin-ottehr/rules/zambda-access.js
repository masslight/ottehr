// @ts-check
'use strict';

const { property, resources, valueOf } = require('../lib/json-ast');

/**
 * Every zambda in a `zambdas` spec file says who may invoke it:
 *
 *   "access": { "minimumEhrRole": "staff" }            Staff and every EHR role after it
 *   "access": { "patient": true }                      patients, from the patient portal
 *   "access": { "minimumEhrRole": "staff", "patient": true }
 *   "access": { "billingAdmin": true }                 Billing Admins, from the billing app
 *   "access": { "m2mOnly": true }                      no user: other zambdas, crons and scripts only
 *
 * Roles get their `Zambda:InvokeFunction` grants generated from this (see packages/spec/src/zambda-access.ts),
 * so an `http_auth` zambda without it is one no user can invoke, which nobody notices before it is deployed:
 * the local server does not check access policies. `http_open` zambdas are public, so they declare `access`
 * only when an app also calls them with the user's token. Crons and subscriptions are never invoked by a user,
 * so `access` on one would be misleading.
 *
 * The checks mirror zambdaAccessProblems in packages/spec, which fails generation on the same input; a test
 * holds the two together.
 */

/**
 * @typedef {'missing' | 'empty' | 'invalid' | 'unknownKey' | 'invalidRole' | 'invalidFlag' | 'm2mOnlyWithGrants' | 'm2mOnlyOpen' | 'notUserInvokable'} MessageId
 * @typedef {[{ ehrRoles: string[] }]} Options
 */

const EHR_ROLES = ['staff', 'clinician', 'provider', 'administrator'];
const FLAGS = ['patient', 'billingAdmin', 'm2mOnly'];
const NOT_USER_INVOKABLE_TYPES = ['cron', 'subscription'];

/** @param {unknown} value */
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** @type {import('@typescript-eslint/utils').TSESLint.RuleModule<MessageId, Options>} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'every zambda says who may invoke it',
    },
    schema: [
      {
        type: 'object',
        properties: {
          ehrRoles: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missing:
        'Zambda "{{zambda}}" does not say who may invoke it, so no user could. Add "access": { "minimumEhrRole": "<{{roles}}>" } for the least-privileged EHR role that needs it, { "patient": true } for the patient portal, { "billingAdmin": true } for the billing app, a combination of those, or { "m2mOnly": true } if only other zambdas and scripts call it.',
      empty:
        'Zambda "{{zambda}}" has an empty "access", so no user could invoke it. Set "minimumEhrRole" (one of {{roles}}), "patient" or "billingAdmin", or say { "m2mOnly": true } if no user should.',
      invalid: 'The "access" of zambda "{{zambda}}" is an object, e.g. { "minimumEhrRole": "staff" }.',
      unknownKey: '"{{key}}" is not an "access" key. The keys are minimumEhrRole, patient, billingAdmin and m2mOnly.',
      invalidRole: '"minimumEhrRole" is one of {{roles}}, least access first.',
      invalidFlag: '"{{key}}" is true, or left out.',
      m2mOnlyWithGrants:
        '"m2mOnly" means no user may invoke zambda "{{zambda}}", so it cannot be combined with {{grants}}.',
      m2mOnlyOpen: 'Zambda "{{zambda}}" is http_open, which anyone may invoke: remove "m2mOnly".',
      notUserInvokable: 'Zambda "{{zambda}}" is a {{type}} zambda, which no user invokes: remove "access".',
    },
  },
  defaultOptions: [{ ehrRoles: EHR_ROLES }],
  create(context) {
    const ehrRoles = context.options[0]?.ehrRoles ?? EHR_ROLES;
    const roles = ehrRoles.join(', ');

    return {
      Program(program) {
        for (const { key: zambda, property: declaration, object } of resources(
          /** @type {any} */ (program),
          'zambdas'
        )) {
          const typeProperty = property(object, 'type');
          const type = typeProperty ? valueOf(typeProperty.value) : undefined;
          const accessProperty = property(object, 'access');

          if (typeof type === 'string' && NOT_USER_INVOKABLE_TYPES.includes(type)) {
            if (accessProperty) {
              context.report({
                node: /** @type {any} */ (accessProperty),
                messageId: 'notUserInvokable',
                data: { zambda, type },
              });
            }
            continue;
          }
          if (!accessProperty) {
            if (type === 'http_auth') {
              context.report({
                node: /** @type {any} */ (declaration.key),
                messageId: 'missing',
                data: { zambda, roles },
              });
            }
            continue;
          }

          const access = /** @type {Record<string, unknown>} */ (valueOf(accessProperty.value));
          if (!isRecord(access) || accessProperty.value.type !== 'ObjectExpression') {
            context.report({ node: /** @type {any} */ (accessProperty.value), messageId: 'invalid', data: { zambda } });
            continue;
          }

          let reported = false;
          /** @param {string} key */
          const nodeOf = (key) => /** @type {any} */ (property(/** @type {any} */ (accessProperty.value), key));
          for (const key of Object.keys(access)) {
            if (key === 'minimumEhrRole') {
              if (typeof access[key] !== 'string' || !ehrRoles.includes(access[key])) {
                context.report({ node: nodeOf(key), messageId: 'invalidRole', data: { roles } });
                reported = true;
              }
            } else if (FLAGS.includes(key)) {
              if (access[key] !== true) {
                context.report({ node: nodeOf(key), messageId: 'invalidFlag', data: { key } });
                reported = true;
              }
            } else {
              context.report({ node: nodeOf(key), messageId: 'unknownKey', data: { key } });
              reported = true;
            }
          }

          const grants = ['minimumEhrRole', 'patient', 'billingAdmin'].filter((key) => key in access);
          if (access.m2mOnly === true) {
            if (grants.length) {
              context.report({
                node: nodeOf('m2mOnly'),
                messageId: 'm2mOnlyWithGrants',
                data: { zambda, grants: grants.join(', ') },
              });
            }
            if (type === 'http_open') {
              context.report({ node: nodeOf('m2mOnly'), messageId: 'm2mOnlyOpen', data: { zambda } });
            }
          } else if (!grants.length && !reported) {
            context.report({ node: /** @type {any} */ (accessProperty), messageId: 'empty', data: { zambda, roles } });
          }
        }
      },
    };
  },
};
