import { spawn } from "node:child_process";
import path from "node:path";
import { z, type ZodType } from "zod";
import type { AgentKind } from "@/lib/command";

export type AgentSession =
  | { mode: "new"; id: string }
  /** continue the session itself, so later turns see this exchange too */
  | { mode: "resume"; id: string }
  | { mode: "fork"; resumeId: string }
  | { mode: "none" };

export type RunnerEvent =
  | { type: "activity"; text: string }
  | { type: "delta"; text: string }
  /** the streamed field as it is written: appended, or (with `reset`) started over */
  | { type: "draft"; text: string; reset?: boolean };

export interface RunAgentOptions<T> {
  cwd: string;
  prompt: string;
  appendSystemPrompt: string;
  schema: ZodType<T>;
  session: AgentSession;
  /**
   * Name of a top-level string field of the structured output to stream while it is written: its text
   * so far is reported through `draft` events.
   */
  streamField?: string;
  onEvent?: (e: RunnerEvent) => void;
  signal?: AbortSignal;
}

export interface RunAgentResult<T> {
  output: T;
  sessionId: string;
}

export class AgentRunError extends Error {
  constructor(
    message: string,
    readonly reason: "spawn" | "timeout" | "aborted" | "exit" | "result" | "validation",
  ) {
    super(message);
    this.name = "AgentRunError";
  }
}

export const STDERR_TAIL = 2000;
/** The streamed field is reported at most this often, however small the fragments it arrives in. */
export const DRAFT_INTERVAL_MS = 50;

export function jsonSchemaFor(schema: ZodType): string {
  const js = z.toJSONSchema(schema) as Record<string, unknown>;
  delete js.$schema;
  return JSON.stringify(js);
}

export function short(s: string, n = 120): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

export function rel(cwd: string, p: unknown): string {
  if (typeof p !== "string") return "";
  const r = path.isAbsolute(p) ? path.relative(cwd, p) : p;
  return (r && !r.startsWith("..") ? r : p).replace(/\\/g, "/");
}

export function killTree(pid: number | undefined) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {}
}

/** Prefix a raw CLI session/conversation ID with the agent that owns it so cross-agent switches stay safe. */
export function encodeSessionId(agent: AgentKind, rawId: string): string {
  return rawId ? `${agent}:${rawId}` : "";
}

/** Extract the raw session/conversation ID if it belongs to `agent`; legacy unprefixed UUIDs belong to `claude`. */
export function decodeSessionFor(agent: AgentKind, stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (stored.startsWith("agy:")) return agent === "agy" ? stored.slice(4) || null : null;
  if (stored.startsWith("claude:")) return agent === "claude" ? stored.slice(7) || null : null;
  return agent === "claude" ? stored : null;
}

/** Resolve an `AgentSession` into raw CLI IDs owned by `agent` (dropping incompatible IDs to `mode: "none"`). */
export function normalizeSessionFor(agent: AgentKind, session: AgentSession): AgentSession {
  switch (session.mode) {
    case "new": {
      const raw = session.id.replace(/^(agy|claude):/, "");
      return { mode: "new", id: raw };
    }
    case "resume": {
      const id = decodeSessionFor(agent, session.id);
      return id ? { mode: "resume", id } : { mode: "none" };
    }
    case "fork": {
      const resumeId = decodeSessionFor(agent, session.resumeId);
      return resumeId ? { mode: "fork", resumeId } : { mode: "none" };
    }
    case "none":
      return session;
  }
}
