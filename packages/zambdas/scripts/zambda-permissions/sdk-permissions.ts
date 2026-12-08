/**
 * What access policy a call to an Oystehr service other than FHIR needs.
 *
 * The SDK documents it on each method, as generated from Oystehr's API definitions:
 *
 *     Access Policy Action: `Zambda:InvokeFunction`
 *     Access Policy Resource: `Zambda:Function`
 *
 * so the requirement is read from there and nothing is kept by hand, except for the few members the SDK adds on
 * top of the API (`z3.uploadFile` is `z3.getPresignedUrl` and an upload), which carry no documentation of their own.
 */

export interface ServicePermission {
  action: string;
  resource: string;
}

const ACTION_LINE = /^(?:Access Policy )?Actions?:\s*(.+)$/;
const RESOURCE_LINE = /^Access Policy Resources?:\s*(.+)$/;
const NO_REQUIREMENTS = /no access policy requirements/i;
const NAME = /[A-Za-z0-9]+:[A-Za-z0-9*:+-]+/g;

const Z3_OBJECT = 'Z3:BucketName:ObjectPath';

// Members the SDK adds to a service that send nothing themselves.
const SENDS_NOTHING = new Set(['rcm.constructPayerUrl', 'conversation.getConversationIdFromEncounter']);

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
  if (SENDS_NOTHING.has(member)) return [];
  if (WRAPPERS[member]) return WRAPPERS[member];

  const permissions: ServicePermission[] = [];
  let actions: string[] = [];
  for (const line of documentation.split('\n').map((l) => l.trim())) {
    const action = ACTION_LINE.exec(line);
    const resource = RESOURCE_LINE.exec(line);
    if (action) {
      actions = action[1].match(NAME) ?? [];
    } else if (resource) {
      for (const name of resource[1].match(NAME) ?? []) {
        for (const each of actions) permissions.push({ action: each, resource: name });
      }
    }
  }
  if (permissions.length > 0) return permissions;
  return NO_REQUIREMENTS.test(documentation) ? [] : undefined;
}
