/**
 * What access policy a call to an Oystehr service other than FHIR needs.
 *
 * The SDK documents it on each method, as generated from Oystehr's API definitions:
 *
 *     Access Policy Action: `Zambda:InvokeFunction`
 *     Access Policy Resource: `Zambda:Function`
 *
 * so the requirement is read from there and nothing is kept by hand, except for the few members the SDK adds on
 * top of the API (`z3.uploadFile` is `z3.getPresignedUrl` and an upload), which carry no documentation of their own,
 * and the few whose documentation names a permission Oystehr does not check (`CORRECTED_ACTIONS`, `CORRECTED_CALLS`).
 *
 * Two things the documentation leaves to the call are read from its argument (see `decidingPropertyOf`): which
 * function a Zambda call is on, and whether a presigned Z3 URL is for an upload or a download.
 */

export interface ServicePermission {
  action: string;
  resource: string;
}

const ACTION_LINE = /^(?:Access Policy )?Actions?:\s*(.+)$/;
const RESOURCE_LINE = /^Access Policy Resources?:\s*(.+)$/;
const NO_REQUIREMENTS = /no access policy requirements/i;
const NAME = /[A-Za-z0-9]+:[A-Za-z0-9*:+-]+/g;

// The SDK documents a Z3 resource by its shape, `Z3:BucketName` or `Z3:BucketName:ObjectPath`; in a policy it is a
// path, `Z3:<bucket>/<folder>/<object>` (docs.oystehr.com, Access Policies, Resources). A bucket's name starts with
// the project's ID, which no code here writes, so a role cannot name one: every Z3 permission is on `Z3:*`, as the
// hand-written roles have it. Every other resource is documented by its type (`RCM:Payer`, `Zambda:Secret`), which
// in a policy stands for every resource of the type.
const Z3_SHAPE = /^Z3:BucketName(:ObjectPath)?$/;
const Z3_OBJECT = 'Z3:*';
const ZAMBDA_FUNCTION = 'Zambda:Function';

// Members the SDK adds to a service that send nothing themselves.
const SENDS_NOTHING = new Set(['rcm.constructPayerUrl', 'conversation.getConversationIdFromEncounter']);

// Calls Oystehr allows whatever the caller's policy, though the SDK documents an action for them. Every M2M client
// may read itself: the action on `m2m.me` is the one `m2m.get` needs to read another. As Oystehr's team gave it.
const NEEDS_NOTHING = new Set(['m2m.me']);

// Actions the SDK's documentation misnames, by the name Oystehr checks (docs.oystehr.com, Access Policies, Actions).
const CORRECTED_ACTIONS: Record<string, string> = { 'App:GetM2MClient': 'IAM:GetM2MClient' };

// Calls the SDK documents with a permission Oystehr does not have. The paged lists are documented as
// `Project:ListAllUsers` on `Project:Settings`, which is no action: a role that names it is refused when it is
// created ("invalid action name"). Oystehr checks them as it does the unpaged lists, whose documentation is right.
const CORRECTED_CALLS: Record<string, ServicePermission[]> = {
  'user.listV2': [{ action: 'App:ListAllUsers', resource: 'App:User' }],
  'developer.listV2': [{ action: 'IAM:ListAllDevelopers', resource: 'IAM:Developer' }],
};

// Members the SDK adds that wrap documented calls.
const WRAPPERS: Record<string, ServicePermission[]> = {
  'z3.uploadFile': [{ action: 'Z3:PutObject', resource: Z3_OBJECT }],
  'z3.downloadFile': [{ action: 'Z3:GetObject', resource: Z3_OBJECT }],
  'z3.getPresignedUrlForZ3Url': [
    { action: 'Z3:PutObject', resource: Z3_OBJECT },
    { action: 'Z3:GetObject', resource: Z3_OBJECT },
  ],
  'rcm.getPayerByUrl': [{ action: 'RCM:GetPayer', resource: 'RCM:Payer' }],
};

/**
 * The permissions a call of `service.method` needs, read from the method's documentation in the SDK. An empty list
 * is a call that needs none; `undefined` is a method whose requirements are not documented.
 *
 * Where the documentation offers alternatives (`Z3:PutObject` or `Z3:GetObject`, by an argument), all are returned.
 */
export function servicePermissionsOf(
  service: string,
  method: string,
  documentation: string
): ServicePermission[] | undefined {
  const member = `${service}.${method}`;
  if (SENDS_NOTHING.has(member) || NEEDS_NOTHING.has(member)) return [];
  if (WRAPPERS[member]) return WRAPPERS[member];
  if (CORRECTED_CALLS[member]) return CORRECTED_CALLS[member];

  const permissions: ServicePermission[] = [];
  let actions: string[] = [];
  for (const line of documentation.split('\n').map((l) => l.trim())) {
    const action = ACTION_LINE.exec(line);
    const resource = RESOURCE_LINE.exec(line);
    if (action) {
      actions = (action[1].match(NAME) ?? []).map((name) => CORRECTED_ACTIONS[name] ?? name);
    } else if (resource) {
      for (const name of resource[1].match(NAME) ?? []) {
        for (const each of actions)
          permissions.push({ action: each, resource: Z3_SHAPE.test(name) ? Z3_OBJECT : name });
      }
    }
  }
  if (permissions.length > 0) return permissions;
  return NO_REQUIREMENTS.test(documentation) ? [] : undefined;
}

/**
 * The property of a call's argument that decides what the call needs, for the calls that have one: the `id` of the
 * function a Zambda call is on, and the `action` of a presigned Z3 URL.
 */
export function decidingPropertyOf(
  service: string,
  method: string,
  permissions: ServicePermission[]
): string | undefined {
  if (`${service}.${method}` === 'z3.getPresignedUrl') return 'action';
  return permissions.some((permission) => permission.resource === ZAMBDA_FUNCTION) ? 'id' : undefined;
}

/**
 * What a call needs of `permissions` when its deciding property is `value`; with no value, which is one that is only
 * known at runtime, the most the call could need: every function, an upload and a download.
 */
export function permissionsGiven(
  permissions: ServicePermission[],
  property: string,
  value: string | undefined
): ServicePermission[] {
  if (property === 'id') {
    return permissions.map((permission) =>
      permission.resource === ZAMBDA_FUNCTION
        ? { ...permission, resource: `${ZAMBDA_FUNCTION}:${value ?? '*'}` }
        : permission
    );
  }
  const action = value === 'upload' ? 'Z3:PutObject' : value === 'download' ? 'Z3:GetObject' : undefined;
  return action ? permissions.filter((permission) => permission.action === action) : permissions;
}
