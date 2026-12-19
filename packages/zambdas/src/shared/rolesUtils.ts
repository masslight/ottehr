import Oystehr, { Role, RoleListItem } from '@oystehr/sdk';
import { AccessPolicy, RoleType } from 'utils/lib/types/api/user.types';
import {
  ADMINISTRATOR_RULES,
  CLINICIAN_RULES,
  CUSTOMER_SUPPORT_RULES,
  INACTIVE_RULES,
  MANAGER_RULES,
  PROVIDER_RULES,
  STAFF_RULES,
} from './accessPolicies';

export async function getRoleId(roleName: string, token: string, projectApiUrl: string): Promise<string> {
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const existingRolesResponse = await fetch(`${projectApiUrl}/iam/role`, {
    method: 'GET',
    headers: headers,
  });
  const existingRoles = await existingRolesResponse.json();
  const roleId = existingRoles.find((existingRole: any) => existingRole.name === roleName)?.id;

  if (!roleId) {
    throw new Error('Role not found');
  }

  return roleId;
}

export const allNonPatientRoles = [
  { name: RoleType.Administrator, accessPolicy: ADMINISTRATOR_RULES },
  { name: RoleType.Clinician, accessPolicy: CLINICIAN_RULES },
  { name: RoleType.CustomerSupport, accessPolicy: CUSTOMER_SUPPORT_RULES },
  { name: RoleType.Inactive, accessPolicy: INACTIVE_RULES },
  { name: RoleType.Manager, accessPolicy: MANAGER_RULES },
  { name: RoleType.Provider, accessPolicy: PROVIDER_RULES },
  { name: RoleType.Staff, accessPolicy: STAFF_RULES },
];

type AccessPolicyRule = AccessPolicy['rule'][number];

const grantsZambdas = (rule: AccessPolicyRule): boolean =>
  [rule.resource].flat().some((resource) => resource.startsWith('Zambda:Function'));

/**
 * A role's rules with the zambda grants it already has deployed.
 *
 * The rules in accessPolicies.ts grant no zambdas: those are generated at deploy time from each zambda's
 * "access" in the zambdas spec. Updating a role with them alone would leave its users unable to invoke
 * anything until the next deploy, so the grants the deployed role holds are kept as they are.
 */
export const withDeployedZambdaGrants = (rules: AccessPolicy, deployed: AccessPolicy | undefined): AccessPolicy => ({
  rule: [...rules.rule.filter((rule) => !grantsZambdas(rule)), ...(deployed?.rule ?? []).filter(grantsZambdas)],
});

type UpdateUserRolesReturnType = { [key in RoleType]?: string | undefined };
export const updateUserRoles = async (oystehr: Oystehr): Promise<UpdateUserRolesReturnType> => {
  console.log('Updating user roles.');

  console.log('searching for existing roles for the project');
  let existingRoles: RoleListItem[];
  try {
    existingRoles = await oystehr.role.list();
  } catch {
    throw new Error('Error searching for existing roles');
  }
  console.log('existingRoles: ', existingRoles);

  const allRoles = allNonPatientRoles.map((role) => ({ [role.name]: undefined })) as UpdateUserRolesReturnType;

  for (const role of allNonPatientRoles) {
    const roleName = role.name;
    let foundRole;
    if (existingRoles.length > 0) {
      foundRole = existingRoles.find((existingRole: any) => existingRole.name === roleName);
    }
    let roleResult: Role;
    if (foundRole) {
      console.log(`${roleName} role found: `, foundRole);
      try {
        const deployed = await oystehr.role.get({ roleId: foundRole.id });
        roleResult = await oystehr.role.update({
          roleId: foundRole.id,
          accessPolicy: withDeployedZambdaGrants(role.accessPolicy, deployed.accessPolicy as AccessPolicy),
        });
        console.log(`${roleName} role accessPolicy patched: `, roleResult, JSON.stringify(roleResult.accessPolicy));
      } catch (err) {
        console.error(err);
        throw new Error(`Failed to patch role ${roleName}`);
      }
    } else {
      console.log(`creating ${roleName} role`);
      console.warn(`${roleName} is created without zambda access; the next deploy (terraform apply) grants it.`);
      try {
        roleResult = await oystehr.role.create({ name: roleName, accessPolicy: role.accessPolicy as AccessPolicy });
        console.log(`${roleName} role: `, roleResult, JSON.stringify(roleResult.accessPolicy));
      } catch (err) {
        console.error(err);
        throw new Error(`Failed to create role ${roleName}`);
      }
    }

    allRoles[roleResult.name as RoleType] = roleResult.id;
  }

  return allRoles;
};

export const filterIdsOnlyToTheseRoles = (roles: UpdateUserRolesReturnType, allowedRoles: RoleType[]): string[] => {
  return Object.entries(roles)
    .map(([roleName, id]) => {
      if (id && allowedRoles.includes(roleName as RoleType)) {
        return id;
      }
      return undefined;
    })
    .filter((roleId) => roleId !== undefined);
};
