import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { RunInfo } from "./types";

/** Fetch JSON with loading/error state and a manual refresh. */
export function useFetch<T>(url: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get<T>(url)
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);

  useEffect(() => { refresh(); }, [refresh]);
  return { data, error, loading, refresh, setData };
}

export interface RunEvent {
  type: "run_update";
  run_id: number;
  job_id: number | null;
  repository_id: number | null;
  kind: string;
  status: string;
  progress: RunInfo["progress"];
  options?: Record<string, unknown> | null;
  archive_name: string | null;
}

/**
 * Subscribe to the live SSE stream; invokes handler for each run update.
 * Reconnects with exponential backoff (1s → 30s cap) and calls onReconnect
 * after each successful reconnect so pages can resync state that may have
 * been missed while the stream was down.
 */
export function useLiveRuns(onEvent: (event: RunEvent) => void, onReconnect?: () => void) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;
  const reconnectRef = useRef(onReconnect);
  reconnectRef.current = onReconnect;

  useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;
    let retryMs = 1000;
    let timer: number | undefined;
    let everConnected = false;

    function connect() {
      if (closed) return;
      source = new EventSource("/api/events");
      source.onopen = () => {
        const wasReconnect = everConnected;
        everConnected = true;
        retryMs = 1000;
        if (wasReconnect) reconnectRef.current?.();
      };
      source.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data);
          if (event.type === "run_update") handlerRef.current(event);
        } catch { /* ignore malformed */ }
      };
      source.onerror = () => {
        source?.close();
        if (closed) return;
        const delay = retryMs;
        retryMs = Math.min(retryMs * 2, 30_000);
        timer = window.setTimeout(connect, delay);
      };
    }

    connect();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      source?.close();
    };
  }, []);
}
