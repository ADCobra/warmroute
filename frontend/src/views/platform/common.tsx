import { useEffect, useState, type ReactNode } from 'react';
import { friendly } from '../../errors';
import { useT } from '../../i18n';

/** Loads platform data and reloads when `deps` change (e.g. the demo's journal grows). */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    load().then((d) => live && (setData(d), setError(null))).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, setData };
}

/** Runs one button's work and keeps what went wrong, so a refused tap is never silent. */
export function useAct() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };
  return { act, busy, error };
}

export function Problem({ error }: { error: string | null }) {
  const { t } = useT();
  return error ? <div className="alert small" role="alert">{t(friendly(new Error(error)))}</div> : null;
}

/** Page header in the winter style: a mono label, a big title and one plain sentence. */
export function PageHead({ label, title, children }: { label: string; title: string; children?: ReactNode }) {
  const { t } = useT();
  return (
    <header className="page-head">
      <div className="rule-label">{t(label)}</div>
      <h1 className="page-title">{t(title)}</h1>
      {children && <p className="lead">{children}</p>}
    </header>
  );
}

/** A folded "How it works on AWS" note, so the page stays simple until someone asks. */
export function HowItWorks({ children }: { children: ReactNode }) {
  const { t } = useT();
  return (
    <details className="disclose card">
      <summary>{t('How it works on AWS')}</summary>
      <div className="disclose-body">{children}</div>
    </details>
  );
}

export function Bar({ value, max = 1, tone }: { value: number; max?: number; tone?: 'good' | 'warn' | 'bad' }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return (
    <div className={`slo-bar ${tone ?? ''}`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
