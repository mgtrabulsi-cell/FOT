import { useEffect, useState } from 'react';
import { loadGamewairePickPerformance } from './services/gamewaire';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';

type Performance = Awaited<ReturnType<typeof loadGamewairePickPerformance>>;
type Snapshot = { userId: string; record: Performance; error: boolean; loading: boolean };

export default function useGamewairePickPerformance(userId?: string, refreshKey = 0, autoRefresh = true) {
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const enabled = autoRefresh || !!userId;
  const snapshotKey = userId ?? 'public';
  useEffect(() => {
    if (!autoRefresh || !enabled) return;
    const unsubscribe = subscribeForegroundRefresh(() => setRefresh(value => value + 1));
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && navigator.onLine) setRefresh(value => value + 1);
    }, 30_000);
    return () => { unsubscribe(); window.clearInterval(timer); };
  }, [autoRefresh, enabled]);
  useEffect(() => {
    if (!enabled) { setSnapshot(null); return; }
    let active = true;
    const controller = new AbortController();
    setSnapshot(previous => previous?.userId === snapshotKey
      ? { ...previous, loading: true, error: false }
      : { userId: snapshotKey, record: null as unknown as Performance, loading: true, error: false });
    void loadGamewairePickPerformance(controller.signal).then(record => {
      if (active) setSnapshot({ userId: snapshotKey, record, loading: false, error: false });
    }).catch(() => {
      if (active) setSnapshot(previous => previous?.userId === snapshotKey
        ? { ...previous, loading: false, error: true }
        : { userId: snapshotKey, record: null as unknown as Performance, loading: false, error: true });
    });
    return () => { active = false; controller.abort(); };
  }, [enabled, snapshotKey, refreshKey, refresh]);
  const current = enabled && snapshot?.userId === snapshotKey ? snapshot : null;
  return { record: current?.record ?? null, loading: enabled && (!current || current.loading), error: current?.error ?? false };
}