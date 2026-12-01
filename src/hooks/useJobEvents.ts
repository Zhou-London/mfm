"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { JobDTO, JobEvent } from "@/lib/contracts";

const MAX_LINES = 40;

export interface JobEventHandlers {
  onDone?: (job: JobDTO) => void;
  onError?: (job: JobDTO | null, message: string) => void;
}

/** Subscribe to a job's SSE stream; returns recent activity lines until it finishes. */
export function useJobEvents(jobId: string | null, handlers: JobEventHandlers = {}) {
  const [lines, setLines] = useState<string[]>([]);
  const [finished, setFinished] = useState(false);

  const onDone = useEffectEvent((job: JobDTO) => handlers.onDone?.(job));
  const onError = useEffectEvent((job: JobDTO | null, message: string) =>
    handlers.onError?.(job, message),
  );

  useEffect(() => {
    if (!jobId) return;
    const source = new EventSource(`/api/jobs/${jobId}/events`);
    let deltaOpen = false;

    const push = (line: string, replaceDelta: boolean) =>
      setLines((prev) => {
        const next = replaceDelta && deltaOpen ? [...prev.slice(0, -1), line] : [...prev, line];
        return next.slice(-MAX_LINES);
      });

    let deltaText = "";
    source.onopen = () => {
      deltaOpen = false;
      deltaText = "";
      setLines([]);
    };
    source.onmessage = (msg) => {
      let event: JobEvent;
      try {
        event = JSON.parse(msg.data) as JobEvent;
      } catch {
        return;
      }
      switch (event.type) {
        case "activity":
          push(event.text, false);
          deltaOpen = false;
          deltaText = "";
          break;
        case "delta": {
          deltaText = (deltaText + event.text).replace(/\s+/g, " ").slice(-160);
          push(deltaText.trim(), true);
          deltaOpen = true;
          break;
        }
        case "done":
          source.close();
          setFinished(true);
          onDone(event.job);
          break;
        case "error":
          source.close();
          setFinished(true);
          onError(event.job, event.message);
          break;
      }
    };
    // A non-200 response closes the stream for good: settle from the job record instead.
    source.onerror = () => {
      if (source.readyState !== EventSource.CLOSED) return;
      fetch(`/api/jobs/${jobId}`)
        .then((r) => (r.ok ? (r.json() as Promise<JobDTO>) : null))
        .then((job) => {
          if (job?.status === "running") return;
          setFinished(true);
          if (job?.status === "done") onDone(job);
          else onError(job, job?.error ?? "任务连接失败");
        })
        .catch(() => {
          setFinished(true);
          onError(null, "任务连接失败");
        });
    };
    return () => source.close();
  }, [jobId]);

  return { lines, finished };
}
