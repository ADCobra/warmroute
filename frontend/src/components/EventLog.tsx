import type { EventLogEntry } from '../../../shared/contract';
import { timeAgo } from '../format';

const ICON: Record<string, string> = {
  claim: '✋',
  conflict: '⛔',
  delivery: '✅',
  donation: '🎁',
  rebalance: '🔁',
  weather: '🌡️',
  cancel: '↩️',
  checkin: '💬',
  info: '•',
};

export function EventLog({ events, limit = 12 }: { events: EventLogEntry[]; limit?: number }) {
  if (events.length === 0) return <div className="muted small">Nothing yet.</div>;
  return (
    <ol className="events">
      {events.slice(0, limit).map((e, i) => (
        <li key={`${e.at}-${i}`} className={`ev ev-${e.kind ?? 'info'}`}>
          <span className="ev-icon" aria-hidden>
            {ICON[e.kind ?? 'info']}
          </span>
          <span className="ev-text">{e.text}</span>
          <span className="ev-time">{timeAgo(e.at)}</span>
        </li>
      ))}
    </ol>
  );
}
