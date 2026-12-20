import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AssistantReply, AssistantTurn, State } from '../../../shared/contract';
import { platformCall } from '../api';
import { friendly } from '../errors';
import { useT } from '../i18n';
import { identity } from '../identity';
import { OfflineError } from '../offline';
import { MORE_PAGES } from '../views/morePages';

type Message = { role: 'user'; text: string } | { role: 'assistant'; text: string; reply?: AssistantReply; offline?: boolean; failed?: string };

const MAX = 300;
const TITLES: Record<string, string> = { coordinator: 'Coordinator', volunteer: 'Volunteer', impact: 'Impact', race: 'Race demo', labels: 'QR labels', start: '60-second demo' };
const EXAMPLES = ['Which shelter needs help most?', 'How cold will it be tonight?', 'How do I claim a bundle?', 'What if it drops to 3 degrees?'];

// Kept only while the page is open, so nothing typed here is saved. A different city or role starts again.
let kept: { who: string; messages: Message[] } = { who: '', messages: [] };

/** No signal: the same rules answer from the last plan this device saw. */
async function answerHere(question: string, lang: 'en' | 'hi', history: AssistantTurn[], state: State): Promise<AssistantReply> {
  const [{ answerLang, emergency, rulesAnswer }, { planTours, tourStart }, { straightLineMatrix }] = await Promise.all([
    import('../../../shared/engine/assistant'), import('../../../shared/engine/vrp'), import('../../../shared/engine/routes'),
  ]);
  const now = new Date().toISOString();
  const spoken = answerLang(question, lang);
  const { tenant, role, userId } = identity();
  const answer = emergency(question, spoken) ?? (await rulesAnswer(question, {
    state, lang: spoken, history, actor: { tenant, role, userId }, tours: () => planTours(state, { now, start: tourStart(now), matrix: straightLineMatrix }),
  }));
  return { ...answer, lang: spoken };
}

/** The chat window: questions about tonight and about the app. It only reads (shared/engine/assistant.ts). */
export function Assistant({ state, onClose }: { state: State | null; onClose: () => void }) {
  const { t, lang } = useT();
  const who = `${identity().tenant}|${identity().role}`;
  const [messages, setMessages] = useState<Message[]>(kept.who === who ? kept.messages : []);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    box.current?.focus();
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    kept = { who, messages };
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [who, messages, busy]);

  async function ask(question: string, earlier = messages) {
    const q = question.trim();
    if (!q || busy) return;
    const history: AssistantTurn[] = earlier.filter((m) => m.role === 'user' || m.reply).slice(-6).map((m) => ({ role: m.role, text: m.text.slice(0, 600) }));
    const asked: Message[] = [...earlier, { role: 'user', text: q }];
    setMessages(asked);
    setText('');
    setBusy(true);
    let answer: Message;
    try {
      const reply = await platformCall<AssistantReply>('POST', '/assistant', { question: q, lang, history });
      answer = { role: 'assistant', text: reply.text, reply };
    } catch (e) {
      try {
        if (!(e instanceof OfflineError) || !state) throw e;
        const reply = await answerHere(q, lang, history, state);
        answer = { role: 'assistant', text: reply.text, reply, offline: true };
      } catch {
        answer = { role: 'assistant', text: friendly(e), failed: q };
      }
    }
    kept = { who, messages: [...asked, answer] };
    if (!alive.current) return;
    setMessages([...asked, answer]);
    setBusy(false);
  }

  const submit = (e: FormEvent) => { e.preventDefault(); void ask(text); };

  return (
    <div className="asker" id="asker" role="dialog" aria-label={t('Ask WarmRoute')} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="asker-head">
        <h2>{t('Ask WarmRoute')}</h2>
        {messages.length > 0 && !busy && <button className="linkish" onClick={() => { setMessages([]); box.current?.focus(); }}>{t('Clear')}</button>}
        <button className="x" aria-label={t('Close')} onClick={onClose}>×</button>
      </div>
      <div className="asker-log" ref={log} role="log" aria-label={t('Messages')} tabIndex={0}>
        <p className="asker-msg">{t('Hello! Ask about tonight or how to use the app. I can look things up, but I can’t change anything.')}</p>
        {messages.map((m, i) => m.role === 'user' ? (
          <p key={i} className="asker-msg mine"><span className="sr-only">{t('You')}: </span>{m.text}</p>
        ) : (
          <div key={i} className="asker-msg" lang={m.reply?.lang}>
            <p>{m.failed ? t(m.text) : m.text}</p>
            {m.failed && <button className="linkish" onClick={() => ask(m.failed!, messages.slice(0, i - 1))}>{t('Try again')}</button>}
            {!!m.reply?.pages.length && (
              <div className="asker-links" lang={lang}>
                {m.reply.pages.map((p) => <a key={p} className="pill" href={`#/${p}`}>{t(TITLES[p] ?? MORE_PAGES.find((x) => x.page === p)?.title ?? p)} <span aria-hidden>→</span></a>)}
              </div>
            )}
            {m.reply && (
              <span className="asker-source" lang={lang}>
                {m.offline ? t('Offline: from the last plan this device saw') : m.reply.source === 'bedrock' ? t('Claude on Amazon Bedrock. Check important numbers.') : t('Built-in answer, without AI')}
              </span>
            )}
          </div>
        ))}
        {busy && <p className="asker-msg muted">{t('Looking it up…')}</p>}
      </div>
      {messages.length === 0 && (
        <div className="asker-links asker-examples">
          {EXAMPLES.map((x) => <button key={x} className="pill" onClick={() => ask(t(x))}>{t(x)}</button>)}
        </div>
      )}
      <form onSubmit={submit}>
        <textarea ref={box} rows={1} maxLength={MAX} value={text} placeholder={t('Type your question')} aria-label={t('Your question')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(text); } }} />
        <button className="btn" disabled={busy || !text.trim()}>{t('Send')}</button>
      </form>
      <p className="asker-note">{t('Questions are not saved. In an emergency call 112.')}</p>
    </div>
  );
}
