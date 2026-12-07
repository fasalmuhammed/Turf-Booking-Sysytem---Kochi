import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLive } from '@/context/LiveContext';
import { get } from '@/services/api';
import type { LiveEvent } from '@/services/socket';

const DEFAULT_EVENTS: LiveEvent[] = ['dashboard:updated'];

/**
 * Loads a GET endpoint and keeps it fresh: on screen focus, on pull-to-refresh,
 * and whenever one of the given live events arrives (debounced so a burst of
 * events costs one request). Old data stays visible while reloading.
 */
export function useApi<T>(path: string | null, events: LiveEvent[] = DEFAULT_EVENTS) {
  const { subscribe } = useLive();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [refreshing, setRefreshing] = useState(false);
  const pathRef = useRef(path);
  pathRef.current = path;
  const seq = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'silent') => {
    const p = pathRef.current;
    if (!p) return;
    const my = ++seq.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const res = await get<T>(p);
      if (my !== seq.current) return;
      setData(res);
      setError(null);
    } catch (err) {
      if (my === seq.current) setError(err as Error);
    } finally {
      if (my === seq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    setData(null);
    void load('initial');
  }, [path, load]);

  useFocusEffect(
    useCallback(() => {
      void load('silent');
    }, [load]),
  );

  const eventKey = events.join(',');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wanted = new Set(eventKey.split(','));
    const off = subscribe((e) => {
      if (!wanted.has(e)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load('silent'), 300);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [subscribe, load, eventKey]);

  return { data, error, loading, refreshing, refresh: () => load('refresh'), reload: () => load('silent'), setData };
}
