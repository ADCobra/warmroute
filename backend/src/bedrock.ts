import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { rulesParser, summarize, validPeople } from '../../shared/engine/checkin';
import type { CheckinParser } from '../../shared/engine/types';

/*
 * Reads a shelter caretaker's free-text check-in (English, Hinglish or Hindi) with
 * Claude on Amazon Bedrock. The result is only a proposal shown back for one-tap
 * confirmation; allocation itself never depends on the model. Any failure, timeout
 * or refusal falls back to the built-in keyword parser.
 */

const MODEL = process.env.BEDROCK_MODEL_ID || 'anthropic.claude-opus-5-5';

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

const SYSTEM = `You read short check-in messages from caretakers of winter night shelters in Ranchi, India.
Messages may be in English, Hindi, or Hinglish (Hindi in Latin script), e.g. "aaj raat 30 log, 6 bacche, 4 buzurg, sab bahar so rahe".
Return tonight's headcount split into children, elderly (older people), and adults (everyone else).
If the message gives a total ("log", "people"), adults = total - children - elderly.
"bahar", "footpath", "khule mein" or "outside" mean outdoor; "andar", "hall" or "inside" mean indoor.
For anything the message does not mention, use the current values you are given.`;

let client: AnthropicBedrockMantle | undefined;

export const bedrockParser: CheckinParser = async (text, shelter) => {
  try {
    client ??= new AnthropicBedrockMantle({
      awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || 'ap-south-1',
      timeout: 8000,
      maxRetries: 1,
    });
    const current = JSON.stringify({ ...shelter.people, kind: shelter.kind });
    const response = await client.messages.create({
      model: MODEL,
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
  } catch (e) {
    console.warn('Bedrock check-in failed, using keyword parser:', e instanceof Error ? e.message : e);
    return rulesParser(text, shelter);
  }
};
