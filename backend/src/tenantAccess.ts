import { STSClient, AssumeRoleCommand } from '@aws-sdk/client-sts';
import type { Table } from '../../shared/engine/entities';
import { dynamoTable } from './table';

/*
 * Zero trust inside the API: with TENANT_ROLE_ARN set, a Lambda has no DynamoDB access of its own. For
 * each request it takes on a role tagged with that request's tenant, and IAM allows that session to
 * touch only keys that begin with TENANT#<tenant># (dynamodb:LeadingKeys). A bug that builds the wrong
 * key is refused by AWS, not just by our own code. Sessions are reused until shortly before they expire.
 */
const tables = new Map<string, Table>();
let sts: STSClient | undefined;

function credentialsFor(tenant: string, roleArn: string) {
  return async () => {
    sts ??= new STSClient({});
    const out = await sts.send(new AssumeRoleCommand({ RoleArn: roleArn, RoleSessionName: `tenant-${tenant}`, DurationSeconds: 3600,
      Tags: [{ Key: 'tenant', Value: tenant }] }));
    const c = out.Credentials!;
    // The SDK calls this again when the session is about to expire.
    return { accessKeyId: c.AccessKeyId!, secretAccessKey: c.SecretAccessKey!, sessionToken: c.SessionToken!, expiration: c.Expiration };
  };
}

/** The same session for other AWS clients, or nothing outside AWS. */
export function tenantCredentials(tenant: string) {
  const role = process.env.TENANT_ROLE_ARN;
  return role ? { credentials: credentialsFor(tenant, role) } : {};
}

export function tenantTable(tenant: string): Table {
  const known = tables.get(tenant);
  if (known) return known;
  const table = dynamoTable(process.env.TABLE_NAME!, tenantCredentials(tenant));
  tables.set(tenant, table);
  return table;
}
