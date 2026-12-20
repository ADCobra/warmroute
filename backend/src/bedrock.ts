import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import { createHash } from 'node:crypto';
import { confidence, rulesParser, summarize, validPeople } from '../../shared/engine/checkin';
import type { CheckinParser } from '../../shared/engine/types';
import type { Table } from '../../shared/engine/entities';
import { entityPk } from '../../shared/engine/entities';
import { log } from './obs';

/*
 * Reads a shelter caretaker's free-text check-in (English, Hinglish or Hindi), cheapest way first:
 *   1. the keyword rules, when they understood every number in the message (free);
 *   2. a saved answer, when the same message was read before (one DynamoDB read);
 *   3. Claude Haiku on Amazon Bedrock for ordinary messages;
 *   4. a larger Claude model for long or tangled ones, or when Haiku's answer does not add up.
 * The result is only a proposal shown back for one-tap confirmation; allocation never depends on a
 * model. Any failure, timeout or refusal falls back to the keyword rules.
 */

const SMALL = () => process.env.BEDROCK_SMALL_MODEL_ID || 'global.anthropic.claude-haiku-5-5';
const LARGE = () => process.env.BEDROCK_MODEL_ID || 'global.anthropic.claude-opus-5-5';
const CACHE_DAYS = 30;

const SCHEMA = {
  type: 'object',
  properties: {
    adults: { type: 'integer', description: 'Adults who are neither children nor older people' },
    children: { type: 'integer' },
    elderly: { type: 'integer', description: 'Older people (buzurg)' },
    kind: { type: 'string', enum: ['indoor', 'outdoor'] },
  },
  required: ['adults', 'children', 'elderly', 'kind'],
  additionalProperties: false,
} as const;

const SYSTEM = `You read short check-in messages from caretakers of winter night shelters in India.
Messages may be in English, Hindi, or Hinglish (Hindi in Latin script), e.g. "aaj raat 30 log, 6 bacche, 4 buzurg, sab bahar so rahe".
Return tonight's headcount split into children, elderly (older people), and adults (everyone else).
If the message gives a total ("log", "people"), adults = total - children - elderly.
"bahar", "footpath", "khule mein" or "outside" mean outdoor; "andar", "hall" or "inside" mean indoor.
For anything the message does not mention, use the current values you are given.`;

type Reading = Awaited<ReturnType<CheckinParser>>;
export type Ask = (model: string, text: string, shelter: Parameters<CheckinParser>[1]) => Promise<Reading>;

let client: AnthropicBedrock | undefined;
const askBedrock: Ask = async (model, text, shelter) => {
  client ??= new AnthropicBedrock({
    awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || 'ap-south-1',
    timeout: 8000,
    maxRetries: 1,
  });
  const current = JSON.stringify({ ...shelter.people, kind: shelter.kind });
  const response = await client.messages.create({
    model,
    max_tokens: 2000,
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: `Shelter: ${shelter.name}\nCurrent values: ${current}\nMessage: ${text}` }],
  });
  if (response.stop_reason !== 'end_turn') throw new Error('Stopped: ' + response.stop_reason);
  const block = response.content.find(b => b.type === 'text');
  const data = JSON.parse(block && block.type === 'text' ? block.text : '');
  const people = validPeople(data);
  if (!people || (data.kind !== 'indoor' && data.kind !== 'outdoor')) throw new Error('Invalid reading');
  return { people, kind: data.kind, summary: summarize(people, data.kind), source: 'bedrock' };
};

/** Long messages, several sentences or corrections ("nahi, 25") need the larger model. */
export function isTangled(text: string) {
  return text.length > 160 || (text.match(/\d+/g) ?? []).length > 5 || /\b(nahi|not|except|minus|chhod|sorry|galat|wrong|instead)\b|नहीं|छोड़/i.test(text);
}

export function checkinReader(cache?: { table: Table; pk: string }, ask: Ask = askBedrock): CheckinParser {
  return async (text, shelter) => {
    const rules = await rulesParser(text, shelter);
    if (confidence(text) === 'high') return rules;
    const tangled = isTangled(text);
    // The answer depends on the current values too: they fill in whatever the message leaves out.
    const normal = text.trim().toLowerCase().replace(/\s+/g, ' ');
    const hash = createHash('sha256').update(JSON.stringify([normal, shelter.people, shelter.kind])).digest('hex').slice(0, 32);
    const key = cache && { pk: `${entityPk(cache.pk)}#C#${hash}`, sk: 'C' };
    try {
      if (key) {
        const hit = await cache!.table.get(key);
        if (hit && Number(hit.ttl) > Date.now() / 1000) return hit.reading as Reading;
      }
      let model = tangled ? LARGE() : SMALL();
      let reading: Reading;
      try {
        reading = await ask(model, text, shelter);
      } catch (e) {
        if (tangled) throw e;
        model = LARGE();
        reading = await ask(model, text, shelter);
      }
      log('INFO', 'check-in read by a model', { model });
      if (key) await cache!.table.writeLoose([{ ...key, reading, ttl: Math.floor(Date.now() / 1000) + CACHE_DAYS * 86400 }]).catch(() => {});
      return reading;
    } catch (e) {
      console.warn('Bedrock check-in failed, using keyword parser:', e instanceof Error ? e.message : e);
      return rules;
    }
  };
}
