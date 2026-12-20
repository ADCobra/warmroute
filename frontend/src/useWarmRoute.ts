import { useCallback, useEffect, useRef, useState } from 'react';
import type { State } from '../../shared/contract';
import { api, onState, subscribe } from './api';
import { isOffline, OfflineError, onOfflineChange } from './offline';
import { sandbox } from './sandbox';
import { useIdentity } from './identity';
import { applyDelta } from '../../shared/engine/delta';

const CACHE_KEY = `warmroute.lastState.${sandbox}`;
function cached(): State | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as State | null;
  } catch {
    return null;
  }
}

/** Live shared state, refreshed on every change. Offline, it keeps showing the last plan it saw. */
export function useWarmRoute() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(isOffline());
  const inFlight = useRef(false);
  const again = useRef(false);
  const latest = useRef<State | null>(null);
  const who = useIdentity();

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      again.current = true; // something changed while we were fetching: fetch once more after
      return;
    }
    inFlight.current = true;
    again.current = false;
    try {
      const s = await api.getState();
      latest.current = s;
      setState(s);
      setError(null);
      localStorage.setItem(CACHE_KEY, JSON.stringify(s));
    } catch (e) {
      if (e instanceof OfflineError) setState((s) => s ?? cached());
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      if (again.current) void refresh();
    }
  }, []);

  useEffect(() => {
    refresh();
    const off = onOfflineChange(() => {
      setOffline(isOffline());
      refresh();
    });
    const unsub = subscribe(refresh, (delta) => {
      // While a fetch is under way its answer may or may not include this change, so fetch again.
      const next = latest.current && !inFlight.current ? applyDelta(latest.current, delta) : undefined;
      if (!next) return false;
      latest.current = next;
      setState(next);
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
      return true;
    });
    const unshow = onState((s) => {
      if (inFlight.current) again.current = true; // that fetch may have started before this change
      latest.current = s;
      setState(s);
    });
    return () => {
      off();
      unshow();
      unsub();
    };
  }, [refresh, who.tenant, who.role]);

  // The optimiser plans a moment after a change. The plan is normally pushed; without a push, ask for it.
  const pending = state?.planPending;
  const stamp = state?.updatedAt;
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [pending, stamp, refresh]);

  return { state, error, offline, refresh };
}

/** Simple hash router: #/ (home), #/coordinator, #/volunteer/<id>, #/race */
export function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
