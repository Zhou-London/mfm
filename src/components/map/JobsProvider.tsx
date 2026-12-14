"use client";

import { toast } from "@heroui/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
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
  /** for an explain job: the lesson level being written; null or absent otherwise */
  level?: number | null;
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

/* ---------- Drafts ---------- */

// What a job is writing changes many times a second, and only the view showing it should re-render:
// so drafts live outside React state, keyed by job id.
const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();

function setDraft(jobId: string, text: string | null) {
  if (text === null) drafts.delete(jobId);
  else drafts.set(jobId, text);
  draftListeners.forEach((l) => l());
}

const subscribeDrafts = (listener: () => void) => {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
};

/** The content a running job has written so far ("" before it starts writing, or for no job). */
export function useJobDraft(jobId: string | null | undefined): string {
  return useSyncExternalStore(
    subscribeDrafts,
    () => (jobId ? (drafts.get(jobId) ?? "") : ""),
    () => "",
  );
}

/* ---------- Provider ---------- */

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
      if (j.status === "running") all.set(j.id, { id: j.id, kind: j.kind, nodeId: j.nodeId, level: j.level });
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
    async (job: TrackedJob, ok: boolean, message?: string) => {
      if (!ok) toast.danger(message || "生成失败");
      // The job, with what it wrote, stays on screen until its result has been fetched: the draft turns
      // into the saved content with no empty state in between. Contents first — refetching the map is
      // what drops a job that was running when the page loaded.
      if (job.nodeId) await mutate(keys.contents(mapId, job.nodeId)).catch(() => {});
      await mutate(keys.map(mapId)).catch(() => {});
      void mutate(keys.maps);
      setFinished((prev) => new Set(prev).add(job.id));
      setLocal((prev) => prev.filter((p) => p.id !== job.id));
      setLines((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      setDraft(job.id, null);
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
    onDone: () => void onFinish(job, true),
    onError: (_job, message) => void onFinish(job, false, message),
    onDraft: (text) => setDraft(job.id, text),
  });

  useEffect(() => {
    onLines(job.id, lines);
  }, [job.id, lines, onLines]);

  return null;
}
