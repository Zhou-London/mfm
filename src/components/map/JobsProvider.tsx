"use client";

import { toast } from "@heroui/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useSWRConfig } from "swr";
import { useJobEvents } from "@/hooks/useJobEvents";
import { keys } from "@/lib/api";
import type { JobDTO, JobKind } from "@/lib/contracts";

export interface TrackedJob {
  id: string;
  kind: JobKind;
  nodeId: string | null;
}

interface JobsContextValue {
  jobs: TrackedJob[];
  lines: Record<string, string[]>;
  track: (job: TrackedJob) => void;
}

const JobsContext = createContext<JobsContextValue | null>(null);

export function useJobs() {
  const ctx = useContext(JobsContext);
  if (!ctx) throw new Error("useJobs outside JobsProvider");
  return ctx;
}

/** Running jobs of one node (or the map-level outline job when nodeId is null). */
export function useNodeJobs(nodeId: string | null) {
  const { jobs, lines } = useJobs();
  return useMemo(() => {
    const own = jobs.filter((j) => j.nodeId === nodeId);
    return own.map((j) => ({ ...j, lines: lines[j.id] ?? [] }));
  }, [jobs, lines, nodeId]);
}

interface Props {
  mapId: string;
  activeJobs: JobDTO[];
  onFinish?: (job: TrackedJob, ok: boolean) => void;
  children: ReactNode;
}

export function JobsProvider({ mapId, activeJobs, onFinish, children }: Props) {
  const { mutate } = useSWRConfig();
  const [local, setLocal] = useState<TrackedJob[]>([]);
  const [finished, setFinished] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<Record<string, string[]>>({});

  const jobs = useMemo(() => {
    const all = new Map<string, TrackedJob>();
    for (const j of activeJobs)
      if (j.status === "running") all.set(j.id, { id: j.id, kind: j.kind, nodeId: j.nodeId });
    for (const j of local) all.set(j.id, j);
    return [...all.values()].filter((j) => !finished.has(j.id));
  }, [activeJobs, local, finished]);

  const track = useCallback((job: TrackedJob) => {
    setFinished((prev) => {
      if (!prev.has(job.id)) return prev;
      const next = new Set(prev);
      next.delete(job.id);
      return next;
    });
    setLocal((prev) => (prev.some((p) => p.id === job.id) ? prev : [...prev, job]));
  }, []);

  const setJobLines = useCallback((id: string, next: string[]) => {
    setLines((prev) => (prev[id] === next ? prev : { ...prev, [id]: next }));
  }, []);

  const finish = useCallback(
    (job: TrackedJob, ok: boolean, message?: string) => {
      setFinished((prev) => new Set(prev).add(job.id));
      setLocal((prev) => prev.filter((p) => p.id !== job.id));
      setLines((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      void mutate(keys.map(mapId));
      void mutate(keys.maps);
      if (job.nodeId) void mutate(keys.contents(mapId, job.nodeId));
      if (!ok) toast.danger(message || "生成失败");
      onFinish?.(job, ok);
    },
    [mapId, mutate, onFinish],
  );

  const value = useMemo(() => ({ jobs, lines, track }), [jobs, lines, track]);

  return (
    <JobsContext.Provider value={value}>
      {children}
      {jobs.map((j) => (
        <JobWatcher key={j.id} job={j} onFinish={finish} onLines={setJobLines} />
      ))}
    </JobsContext.Provider>
  );
}

function JobWatcher({
  job,
  onLines,
  onFinish,
}: {
  job: TrackedJob;
  onLines: (id: string, lines: string[]) => void;
  onFinish: (job: TrackedJob, ok: boolean, message?: string) => void;
}) {
  const { lines } = useJobEvents(job.id, {
    onDone: () => onFinish(job, true),
    onError: (_job, message) => onFinish(job, false, message),
  });

  useEffect(() => {
    onLines(job.id, lines);
  }, [job.id, lines, onLines]);

  return null;
}
