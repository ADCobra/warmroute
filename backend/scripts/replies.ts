import { readFileSync, writeFileSync } from 'node:fs';
import type Anthropic from '@anthropic-ai/sdk';
import { bedrockAssistant } from '../src/assistant';
import { bedrockDrafter } from '../src/nightplan';

/*
 * For the film, while Amazon Bedrock is locked on our account: the app's own Claude code (prompts, tools, number
 * checks) with replies Claude wrote outside Bedrock, kept in a file. Only scripts/local.ts can load this.
 * A turn with no saved reply writes the request to <file>.next.json, so that Claude can answer it, and fails.
 */
export function savedReplies(file: string) {
  const reply = (part: 'assistant' | 'plan') => async (body: Anthropic.MessageCreateParamsNonStreaming) => {
    const turn = body.messages.filter(m => m.role === 'assistant').length;
    const content = JSON.parse(readFileSync(file, 'utf8'))[part]?.[turn] as Anthropic.ContentBlock[] | undefined;
    if (!content) {
      writeFileSync(file + '.next.json', JSON.stringify({ part, turn, system: body.system, messages: body.messages }, null, 1));
      throw new Error(`No saved reply for ${part}, turn ${turn}`);
    }
    return { content, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } } as unknown as Anthropic.Message;
  };
  return { assistant: bedrockAssistant(reply('assistant'), 'claude'), draft: bedrockDrafter(reply('plan'), 'claude') };
}
