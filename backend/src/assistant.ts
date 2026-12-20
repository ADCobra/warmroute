import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import type Anthropic from '@anthropic-ai/sdk';
import { ASSISTANT_TOOLS, assistantPrompt, assistantTool, HELP, rulesAnswer, unsupportedNumbers, type Assistant } from '../../shared/engine/assistant';
import { log } from './obs';

/*
 * The chat helper on Claude (Amazon Bedrock). Its tools only read, so the worst a strange question can do
 * is get a strange answer. An answer with a number that no tool gave is sent back once; after that, or on
 * any error or when time runs out, the fixed rules answer, so the person always gets a reply.
 */
const MAX_TURNS = 5;
/** API Gateway gives up after 30 seconds. */
const BUDGET_MS = 20_000;
type Create = (body: Anthropic.MessageCreateParamsNonStreaming, timeout: number) => Promise<Anthropic.Message>;

let client: AnthropicBedrock | undefined;
const askBedrock: Create = (body, timeout) => {
  client ??= new AnthropicBedrock({ awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || 'ap-south-1', maxRetries: 0 });
  return client.messages.create(body, { timeout });
};

export function bedrockAssistant(create: Create = askBedrock, model = process.env.BEDROCK_SMALL_MODEL_ID || 'global.anthropic.claude-haiku-5-5'): Assistant {
  return async (question, ctx) => {
    try {
      const messages: Anthropic.MessageParam[] = [];
      for (const x of ctx.history) if (messages.length || x.role === 'user') messages.push({ role: x.role, content: x.text || '…' });
      messages.push({ role: 'user', content: question });
      const seen: unknown[] = [question, ...ctx.history.filter(x => x.role === 'user').map(x => x.text), ...HELP.map(h => h.en), '112 108'];
      const tools: string[] = [];
      let refused = false;
      const ends = Date.now() + BUDGET_MS;
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const left = ends - Date.now();
        if (left < 1000) throw new Error('Out of time');
        const r = await create({ model, max_tokens: 1500, system: assistantPrompt(ctx), output_config: { effort: 'low' }, tools: ASSISTANT_TOOLS as unknown as Anthropic.Tool[], tool_choice: { type: 'auto' }, messages }, left);
        const calls = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        const said = r.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(' ').trim();
        if (!calls.length && r.stop_reason !== 'end_turn') throw new Error(`Stopped: ${r.stop_reason}`);
        if (calls.length && r.stop_reason !== 'tool_use') throw new Error(`Stopped: ${r.stop_reason}`);
        const results: Anthropic.ToolResultBlockParam[] = [];
        const final = calls.find(c => c.name === 'answer');
        // Facts first, even when the model asks for them and answers in the same breath.
        for (const call of calls.filter(c => c !== final)) {
          try {
            const out = await assistantTool(call.name, (call.input ?? {}) as Record<string, unknown>, ctx);
            tools.push(call.name);
            seen.push(out, call.input);
            results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out) });
          } catch (e) {
            results.push({ type: 'tool_result', tool_use_id: call.id, content: e instanceof Error ? e.message : String(e), is_error: true });
          }
        }
        let problem = '';
        if (final || !calls.length) {
          const input = (final?.input ?? { text: said, pages: [] }) as { text?: unknown; pages?: unknown };
          const text = typeof input.text === 'string' ? input.text.trim() : '';
          const odd = unsupportedNumbers(text, seen);
          if (!text || text.length > 1200) problem = 'Give one to four short sentences.';
          else if (odd.length) problem = `These numbers are not in any tool result: ${odd.join(', ')}. Use only numbers from the tools, then answer again.`;
          else return { source: 'bedrock', text, pages: Array.isArray(input.pages) ? input.pages.filter((p): p is string => typeof p === 'string') : [], tools: [...new Set(tools)] };
          if (refused) throw new Error(problem);
          refused = true;
        }
        if (final) results.push({ type: 'tool_result', tool_use_id: final.id, content: problem, is_error: true });
        messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: results.length ? results : problem });
      }
      throw new Error('Too many turns');
    } catch (e) {
      log('WARN', 'chat helper: using the rules', { error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return rulesAnswer(question, ctx);
    }
  };
}
