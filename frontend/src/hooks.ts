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
  archive_name: string | null;
}

/** Subscribe to the live SSE stream; invokes handler for each run update. */
export function useLiveRuns(onEvent: (event: RunEvent) => void) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    const source = new EventSource("/api/events");
    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data);
        if (event.type === "run_update") handlerRef.current(event);
      } catch { /* ignore malformed */ }
    };
    return () => source.close();
  }, []);
}
