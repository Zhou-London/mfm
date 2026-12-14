import { and, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { JobDTO, JobEvent, JobKind } from "@/lib/contracts";
import { getDb } from "./db/client";
import { jobs } from "./db/schema";

const BUFFER_MAX = 300;
/** keep finished jobs in memory a little while so late subscribers get the replay */
const RETAIN_MS = 5 * 60_000;

type Listener = (e: JobEvent) => void;

interface LiveJob {
  mapId: string;
  dedupeKey: string;
  settled: Promise<void>;
  abort: AbortController;
  buffer: JobEvent[];
  /** The content being written, so far. Kept apart from the buffer: it arrives in hundreds of pieces. */
  draft: string;
  listeners: Set<Listener>;
  finished: boolean;
}

const g = globalThis as unknown as { __mfmJobs?: Map<string, LiveJob> };
const live: Map<string, LiveJob> = (g.__mfmJobs ??= new Map());

export type Emit = (
  e:
    | { type: "activity"; text: string }
    | { type: "delta"; text: string }
    | { type: "draft"; text: string; reset?: boolean },
) => void;

type JobRow = typeof jobs.$inferSelect;

export function toJobDTO(r: JobRow): JobDTO {
  return {
    id: r.id,
    mapId: r.mapId,
    nodeId: r.nodeId,
    kind: r.kind,
    level: r.level,
    status: r.status,
    error: r.error,
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
  };
}

export async function getJob(jobId: string): Promise<JobDTO | null> {
  const row = await getDb().select().from(jobs).where(eq(jobs.id, jobId)).get();
  return row ? toJobDTO(row) : null;
}

export async function runningJobsForMap(mapId: string): Promise<JobDTO[]> {
  const rows = await getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.mapId, mapId), eq(jobs.status, "running")))
    .all();
  return rows.map(toJobDTO);
}

function publish(jobId: string, e: JobEvent) {
  const lj = live.get(jobId);
  if (!lj) return;
  if (e.type === "draft") {
    lj.draft = e.reset ? e.text : lj.draft + e.text;
  } else {
    lj.buffer.push(e);
    if (lj.buffer.length > BUFFER_MAX) {
      // keep the first status event so late subscribers still learn the job identity
      const head = lj.buffer[0]?.type === "status" ? [lj.buffer[0]] : [];
      lj.buffer = [...head, ...lj.buffer.slice(-(BUFFER_MAX - head.length))];
    }
  }
  for (const l of lj.listeners) {
    try {
      l(e);
    } catch {}
  }
}

export interface StartJobInput {
  kind: JobKind;
  mapId: string;
  nodeId: string | null;
  /** for an explain job: the lesson level being written */
  level?: number;
  /**
   * Request parameters that make two jobs of the same (kind, mapId, nodeId) equivalent,
   * e.g. the follow-up question or the visualization kind + hint. Defaults to "".
   */
  dedupeKey?: string;
}

/**
 * Create a job row and run `fn` in the background. Returns immediately.
 * A running job with the same (kind, mapId, nodeId) and the same dedupeKey is reused
 * instead of starting a new one; differing parameters always start a new job.
 */
export async function startJob(input: StartJobInput, fn: (emit: Emit, signal: AbortSignal) => Promise<void>): Promise<JobDTO> {
  const db = getDb();
  const dedupeKey = input.dedupeKey ?? "";
  const candidates = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.kind, input.kind),
        eq(jobs.mapId, input.mapId),
        input.nodeId === null ? isNull(jobs.nodeId) : eq(jobs.nodeId, input.nodeId),
        eq(jobs.status, "running"),
      ),
    )
    .all();
  const existing = candidates.find((r) => {
    const lj = live.get(r.id);
    return lj && !lj.finished && lj.dedupeKey === dedupeKey;
  });
  if (existing) return toJobDTO(existing);

  const row: JobRow = {
    id: nanoid(),
    mapId: input.mapId,
    nodeId: input.nodeId,
    kind: input.kind,
    level: input.level ?? null,
    status: "running",
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  await db.insert(jobs).values(row);
  const dto = toJobDTO(row);
  const abort = new AbortController();
  let markSettled = () => {};
  const settled = new Promise<void>((r) => (markSettled = r));
  live.set(row.id, {
    mapId: row.mapId,
    dedupeKey,
    abort,
    settled,
    buffer: [],
    draft: "",
    listeners: new Set(),
    finished: false,
  });
  publish(row.id, { type: "status", job: dto });

  const emit: Emit = (e) => publish(row.id, e);

  void (async () => {
    let error: string | null = null;
    try {
      await fn(emit, abort.signal);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      console.error(`[mfm] job ${row.kind} ${row.id} failed:`, error);
    }
    const finishedAt = Date.now();
    const status = error ? "error" : "done";
    try {
      await db.update(jobs).set({ status, error, finishedAt }).where(eq(jobs.id, row.id));
    } catch {
      // map deleted meanwhile (cascade) — nothing to persist
    }
    const final: JobDTO = { ...dto, status, error, finishedAt };
    publish(row.id, error ? { type: "error", job: final, message: error } : { type: "done", job: final });
    const lj = live.get(row.id);
    if (lj) {
      lj.finished = true;
      lj.draft = "";
      lj.listeners.clear();
    }
    markSettled();
    setTimeout(() => live.delete(row.id), RETAIN_MS).unref?.();
  })();

  return dto;
}

/**
 * Subscribe to a job's events. Returns the buffered events (replay) and an unsubscribe function,
 * or null if the job is not live in this process. The replay ends with the draft written so far, as
 * one event, so a late subscriber catches up with the text.
 */
export function subscribeJob(
  jobId: string,
  listener: Listener,
): { replay: JobEvent[]; finished: boolean; unsubscribe: () => void } | null {
  const lj = live.get(jobId);
  if (!lj) return null;
  const replay: JobEvent[] = [...lj.buffer];
  if (lj.draft) replay.push({ type: "draft", text: lj.draft, reset: true });
  if (!lj.finished) lj.listeners.add(listener);
  return { replay, finished: lj.finished, unsubscribe: () => lj.listeners.delete(listener) };
}

/** Abort every running job of a map (e.g. before deleting it); resolves once they have settled. */
export async function abortJobsForMap(mapId: string): Promise<void> {
  const pending: Promise<void>[] = [];
  for (const lj of live.values()) {
    if (lj.mapId === mapId && !lj.finished) {
      lj.abort.abort();
      pending.push(lj.settled);
    }
  }
  await Promise.all(pending);
}
