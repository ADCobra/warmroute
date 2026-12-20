import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import type Anthropic from '@anthropic-ai/sdk';
import { callTool, readPlan, rulesDraft, SYSTEM, TOOLS, unsupported, type Drafter } from '../../shared/engine/nightplan';
import { log } from './obs';

/*
 * The night-plan agent: Claude on Amazon Bedrock with four read-only tools and one that hands the plan in.
 * The loop is written out, not left to a helper, because every step is recorded and checked here. Its
 * plan is refused when it has the wrong shape or quotes a number no tool gave; after that, or on any
 * error, the fixed rules write the plan, so there is always something for the coordinator to read.
 */
const MAX_TURNS = 8;
/** The worker runs for 240 seconds (infra/template.yaml): stop asking early enough to fall back to the rules. */
const BUDGET_MS = 110_000;
type Create = (body: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

let client: AnthropicBedrock | undefined;
const askBedrock: Create = body => {
  client ??= new AnthropicBedrock({ awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || 'ap-south-1', timeout: 50_000, maxRetries: 1 });
  return client.messages.create(body);
};

export function bedrockDrafter(create: Create = askBedrock, model = process.env.BEDROCK_MODEL_ID || 'global.anthropic.claude-opus-5-5'): Drafter {
  return async ctx => {
    const tools: { name: string; input: Record<string, unknown> }[] = [];
    const tokens = { input: 0, output: 0 };
    try {
      const messages: Anthropic.MessageParam[] = [{ role: 'user', content: 'Draft the plan for tonight.' }];
      const seen: unknown[] = [];
      let refused = 0;
      const started = Date.now();
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        if (Date.now() - started > BUDGET_MS) throw new Error('Out of time');
        const r = await create({ model, max_tokens: 8000, system: SYSTEM, output_config: { effort: 'medium' }, tools: TOOLS as unknown as Anthropic.Tool[], tool_choice: { type: 'auto' }, messages });
        tokens.input += r.usage.input_tokens;
        tokens.output += r.usage.output_tokens;
        const calls = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        if (r.stop_reason !== 'tool_use' || !calls.length) {
          if (r.stop_reason !== 'end_turn' || turn === MAX_TURNS - 1) throw new Error(`Stopped: ${r.stop_reason}`);
          messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: 'Please hand the plan in with submit_plan.' });
          continue;
        }
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const call of calls) {
          const input = (call.input ?? {}) as Record<string, unknown>;
          const answer = (content: string, is_error = false) => results.push({ type: 'tool_result', tool_use_id: call.id, content, ...(is_error && { is_error }) });
          if (call.name !== 'submit_plan') {
            tools.push({ name: call.name, input });
            try {
              const out = await callTool(call.name, input, ctx);
              seen.push(out, input);
              answer(JSON.stringify(out));
            } catch (e) {
              answer(e instanceof Error ? e.message : String(e), true);
            }
            continue;
          }
          const content = readPlan(input, ctx.state);
          const odd = typeof content === 'string' ? [] : unsupported(content, seen);
          if (typeof content !== 'string' && !odd.length) return { content, source: 'bedrock', model, tools, tokens };
          if (++refused > 1) throw new Error(typeof content === 'string' ? content : `Numbers no tool gave: ${odd.join(', ')}`);
          answer(typeof content === 'string' ? content : `These numbers are not in any tool result: ${odd.join(', ')}. Use only numbers from the tools, then submit again.`, true);
        }
        messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: results });
      }
      throw new Error('Too many turns');
    } catch (e) {
      const note = e instanceof Error ? e.message.slice(0, 200) : String(e);
      log('WARN', 'night plan: using the rules', { error: note });
      return { ...(await rulesDraft(ctx)), note: 'The model’s draft could not be used, so the rules wrote this one.', ...(tokens.input && { tokens }) };
    }
  };
}
