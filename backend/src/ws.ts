import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { actorFrom } from '../../shared/engine/http';
import { sandboxKey } from '../../shared/engine/service';
import { cell } from './config';

/*
 * WebSocket API (API Gateway) for real-time updates. A phone connects with
 *   wss://<id>.execute-api.<region>.amazonaws.com/live?sandbox=<id>&tenant=<id>
 * and is remembered under that demo's partition key; the projector (projector.ts) pushes a
 * small update to every phone on that demo after each committed write. Connections expire after 2 hours.
 * Updates carry real data, so with AUTH_REQUIRED the phone must also send its Cognito ID token
 * (&token=...), and it joins the city named in that token, whatever the URL says.
 */

interface WsEvent {
  requestContext: { routeKey: string; connectionId: string };
  queryStringParameters?: Record<string, string | undefined>;
}

/* eslint-disable @typescript-eslint/no-require-imports */
function doc() {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
  return { client: DynamoDBDocumentClient.from(new DynamoDBClient({})), PutCommand, QueryCommand, DeleteCommand };
}
let d: ReturnType<typeof doc>;

let verifier: { verify(token: string): Promise<Record<string, unknown>> } | undefined;
async function readToken(token: string | undefined) {
  if (!token) throw new Error('no token');
  verifier ??= CognitoJwtVerifier.create({ userPoolId: process.env.USER_POOL_ID!, clientId: process.env.USER_POOL_CLIENT_ID!, tokenUse: 'id' }) as never;
  const claims = await verifier!.verify(token);
  if (typeof claims['custom:tenant'] !== 'string') throw new Error('no city in the token');
  return actorFrom(claims, {})!;
}


export async function handler(event: WsEvent) {
  d ??= doc();
  const table = process.env.CONNECTIONS_TABLE!;
  const id = event.requestContext.connectionId;
  if (event.requestContext.routeKey === '$connect') {
    let pk: string, role: string;
    try {
      const q = event.queryStringParameters;
      const who = process.env.AUTH_REQUIRED === '1' ? await readToken(q?.token) : actorFrom(undefined, { 'x-warmroute-tenant': q?.tenant, 'x-warmroute-role': q?.role });
      const tenant = who?.tenant;
      role = who?.role ?? 'coordinator';
      pk = sandboxKey(q?.sandbox, tenant);
      const here = cell();
      if (here && !here.tenants.includes(tenant ?? 'ranchi')) return { statusCode: 421 };
    } catch {
      return { statusCode: 403 };
    }
    await d.client.send(new d.PutCommand({ TableName: table, Item: { pk, id, role, ttl: Math.floor(Date.now() / 1000) + 7200 } }));
    return { statusCode: 200 };
  }
  if (event.requestContext.routeKey === '$disconnect') {
    // The connection id alone does not give the pk: find it with the index on id.
    const out = await d.client.send(new d.QueryCommand({ TableName: table, IndexName: 'byId', KeyConditionExpression: 'id = :id', ExpressionAttributeValues: { ':id': id } }));
    await Promise.all((out.Items ?? []).map((x: { pk: string }) => d.client.send(new d.DeleteCommand({ TableName: table, Key: { pk: x.pk, id } }))));
    return { statusCode: 200 };
  }
  return { statusCode: 200, body: JSON.stringify({ type: 'pong' }) };
}
