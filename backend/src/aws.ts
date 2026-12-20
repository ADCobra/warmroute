import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { traced } from './obs';
import type { FailedEvent } from '../../shared/engine/types';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { GeoRoutesClient, CalculateRouteMatrixCommand, CalculateRoutesCommand } from '@aws-sdk/client-geo-routes';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { straightLine, straightLineMatrix } from '../../shared/engine/routes';
import type { FieldCipher } from '../../shared/engine/privacy';
import type { WebhookJob } from '../../shared/engine/webhooks';
import { tenantCredentials } from './tenantAccess';
import type { Notifier, PhotoStore, RouteMatrix, RoutePlanner } from '../../shared/engine/types';

/*
 * AWS adapters for the engine. Each one is optional: without its environment variable the
 * engine falls back (alerts only in the app, straight-line routes, no photos).
 */

/** Publishes low-stock alerts to an Amazon SNS topic (email / SMS subscribers). */
export function snsNotifier(topicArn: string): Notifier {
  const sns = traced(new SNSClient({}));
  return {
    channel: 'sns',
    async publish(alerts, state) {
      const name = (id: string) => state.shelters.find(s => s.id === id)?.name ?? id;
      const lines = alerts.map(a => `- ${name(a.shelterId)}: ${a.covered} of ${a.need} ${a.item}s covered (${Math.round(100 * a.covered / a.need)}%)`);
      await sns.send(new PublishCommand({
        TopicArn: topicArn,
        Subject: `WarmRoute: ${alerts.length === 1 ? name(alerts[0].shelterId) + ' is' : alerts.length + ' shelters are'} running low tonight`,
        Message: [
          `Tonight's minimum in Ranchi: ${state.forecast.minTempC} °C.`,
          '',
          'Running low on stock:',
          ...lines,
          '',
          `Cause: ${alerts[0].trigger || 'plan update'}.`,
          'Open the WarmRoute coordinator view to send more bundles or record outside donations.',
        ].join('\n'),
        MessageAttributes: {
          shelters: { DataType: 'String', StringValue: alerts.map(a => a.shelterId).join(',') },
        },
      }));
    },
  };
}

const routes = new Map<string, Awaited<ReturnType<RoutePlanner>>>();

/** Road routes from Amazon Location Service (Routes API v2), cached per leg in the warm Lambda. */
export function locationRoutes(): RoutePlanner {
  const geo = traced(new GeoRoutesClient({}));
  return async (from, to) => {
    const key = [from.lat, from.lng, to.lat, to.lng].join(',');
    const cached = routes.get(key);
    if (cached) return cached;
    try {
      const out = await geo.send(new CalculateRoutesCommand({
        Origin: [from.lng, from.lat],
        Destination: [to.lng, to.lat],
        TravelMode: 'Car',
        LegGeometryFormat: 'Simple',
      }), { abortSignal: AbortSignal.timeout(4000) });
      const route = out.Routes?.[0];
      const path = (route?.Legs ?? []).flatMap(l => l.Geometry?.LineString ?? []).map(([lng, lat]) => [lat, lng] as [number, number]);
      if (!route || path.length < 2) throw new Error('No route');
      const result = {
        path,
        distanceKm: Math.round((route.Summary?.Distance ?? 0) / 100) / 10,
        durationMin: Math.max(1, Math.round((route.Summary?.Duration ?? 0) / 60)),
        source: 'amazon-location' as const,
      };
      routes.set(key, result);
      return result;
    } catch (e) {
      console.warn('Amazon Location route failed, using straight line:', e instanceof Error ? e.message : e);
      return straightLine(from, to);
    }
  };
}

/** Driving times between every pair of places in one call. Billed per pair, so callers keep the answer (savedMatrix). */
export function locationMatrix(): RouteMatrix {
  const geo = traced(new GeoRoutesClient({}));
  return async (from, to) => {
    try {
      const out = await geo.send(new CalculateRouteMatrixCommand({
        Origins: from.map(x => ({ Position: [x.lng, x.lat] })),
        Destinations: to.map(x => ({ Position: [x.lng, x.lat] })),
        RoutingBoundary: { Geometry: { AutoCircle: { Margin: 5000, MaxRadius: 100_000 } } },
        TravelMode: 'Car',
      }), { abortSignal: AbortSignal.timeout(6000) });
      const rows = out.RouteMatrix ?? [];
      if (rows.length !== from.length || rows.some(r => r.length !== to.length || r.some(x => x.Error))) throw new Error('Incomplete matrix');
      return { minutes: rows.map(r => r.map(x => x.Duration! / 60)), km: rows.map(r => r.map(x => x.Distance! / 1000)), source: 'amazon-location' };
    } catch (e) {
      console.warn('Amazon Location matrix failed, using straight lines:', e instanceof Error ? e.message : e);
      return straightLineMatrix(from, to);
    }
  };
}

/** Delivery photos in a private S3 bucket, reached only through short-lived presigned URLs. */
export function s3Photos(bucket: string): PhotoStore {
  const s3 = traced(new S3Client({}));
  return {
    uploadUrl: (key, contentType) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }), { expiresIn: 300 }),
    viewUrl: key => getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 600 }),
  };
}

/** Amazon SQS dead-letter queue: failed side effects are kept 14 days for inspection and redrive. */
export function sqsDeadLetter(queueUrl: string) {
  const sqs = traced(new SQSClient({}));
  return async (event: FailedEvent) => {
    await sqs.send(new SendMessageCommand({
      QueueUrl: queueUrl,
      MessageBody: JSON.stringify(event),
      MessageAttributes: { type: { DataType: 'String', StringValue: event.type } },
    }));
  };
}

/**
 * Check-ins wait in an Amazon SQS queue. MessageGroupId is the city, which makes it a fair queue: when one
 * city sends thousands of messages, the others' messages still go through first in, first out.
 */
export function sqsIngest(queueUrl: string) {
  const sqs = traced(new SQSClient({}));
  return async (message: { tenant?: string }) => {
    await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(message), MessageGroupId: message.tenant ?? 'ranchi' }));
  };
}

/** Work for the night-plan worker (backend/src/nightplan.ts). */
export function sqsDrafts(queueUrl: string) {
  const sqs = traced(new SQSClient({}));
  return async (job: { draft: string; tenant?: string }) => {
    await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(job), MessageGroupId: job.tenant ?? 'ranchi' }));
  };
}

/** Work for the webhook sender (backend/src/webhooks.ts). */
export function sqsHooks(queueUrl: string) {
  const sqs = traced(new SQSClient({}));
  return async (job: WebhookJob) => {
    await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(job) }));
  };
}

const ciphers = new Map<string, FieldCipher>();
/**
 * Field encryption with AWS KMS. The key never leaves KMS, each use is in CloudTrail, and the city's own
 * session can only open values sealed for that city (infra/template.yaml, TenantRole).
 */
export function kmsCipher(keyArn: string, tenant: string): FieldCipher {
  const known = ciphers.get(tenant);
  if (known) return known;
  const kms = traced(new KMSClient({ ...tenantCredentials(tenant) }));
  const cipher: FieldCipher = {
    name: 'kms',
    async seal(text, EncryptionContext) {
      const out = await kms.send(new EncryptCommand({ KeyId: keyArn, Plaintext: new TextEncoder().encode(text), EncryptionContext }));
      return Buffer.from(out.CiphertextBlob!).toString('base64');
    },
    async open(sealed, EncryptionContext) {
      const out = await kms.send(new DecryptCommand({ KeyId: keyArn, CiphertextBlob: Buffer.from(sealed, 'base64'), EncryptionContext }));
      return new TextDecoder().decode(out.Plaintext);
    },
  };
  ciphers.set(tenant, cipher);
  return cipher;
}
