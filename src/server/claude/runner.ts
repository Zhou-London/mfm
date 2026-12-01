import { spawn } from "node:child_process";
import path from "node:path";
import { z, type ZodType } from "zod";
import { PERMISSIONS } from "@/lib/contracts";
import { loadConfig } from "../config";

/**
 * Tools MFM pre-approves. Only the web tools need it: reads are already allowed inside the map's
 * working directory, and an allow rule for Read would open the whole disk. Anything else that asks
 * for permission is denied (--permission-prompts none).
 */
const APPROVABLE = new Set<string>([...PERMISSIONS.webSearch, ...PERMISSIONS.webFetch]);

export type ClaudeSession =
  | { mode: "new"; id: string }
  | { mode: "fork"; resumeId: string }
  | { mode: "none" };

export type RunnerEvent = { type: "activity"; text: string } | { type: "delta"; text: string };

export interface RunClaudeOptions<T> {
  cwd: string;
  prompt: string;
  appendSystemPrompt: string;
  schema: ZodType<T>;
  model?: string;
  effort?: string;
  /** Claude Code built-in tool names; empty = no tools */
  tools: string[];
  session: ClaudeSession;
  timeoutSec?: number;
  onEvent?: (e: RunnerEvent) => void;
  signal?: AbortSignal;
}

export interface RunClaudeResult<T> {
  output: T;
  sessionId: string;
}

export class ClaudeRunError extends Error {
  constructor(
    message: string,
    readonly reason: "spawn" | "timeout" | "aborted" | "exit" | "result" | "validation",
  ) {
    super(message);
    this.name = "ClaudeRunError";
  }
}

const STDERR_TAIL = 2000;

function jsonSchemaFor(schema: ZodType): string {
  const js = z.toJSONSchema(schema) as Record<string, unknown>;
  delete js.$schema;
  return JSON.stringify(js);
}

function short(s: string, n = 120): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

function rel(cwd: string, p: unknown): string {
  if (typeof p !== "string") return "";
  const r = path.isAbsolute(p) ? path.relative(cwd, p) : p;
  return (r && !r.startsWith("..") ? r : p).replace(/\\/g, "/");
}

/** Human-readable one-liner for a tool_use block. */
function describeTool(cwd: string, name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "Read": {
      const pages = input.pages ? ` (p.${input.pages})` : "";
      return `Read ${rel(cwd, input.file_path)}${pages}`;
    }
    case "Glob":
      return `Glob ${String(input.pattern ?? "")}${input.path ? ` in ${rel(cwd, input.path)}` : ""}`;
    case "Grep":
      return `Grep "${short(String(input.pattern ?? ""), 60)}"${input.path ? ` in ${rel(cwd, input.path)}` : ""}`;
    case "WebSearch":
      return `WebSearch "${short(String(input.query ?? ""), 80)}"`;
    case "WebFetch":
      return `WebFetch ${String(input.url ?? "")}`;
    default: {
      let arg = "";
      try {
        arg = JSON.stringify(input);
      } catch {}
      return short(`${name} ${arg}`);
    }
  }
}

function buildArgs(opts: {
  model: string;
  effort: string;
  tools: string[];
  schemaJson: string;
  appendSystemPrompt: string;
  session: ClaudeSession;
  extraArgs: string[];
}): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--json-schema",
    opts.schemaJson,
    "--model",
    opts.model,
    "--effort",
    opts.effort,
    "--tools",
    opts.tools.join(","),
    ...approved(opts.tools),
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--permission-prompts",
    "none",
    "--append-system-prompt",
    opts.appendSystemPrompt,
  ];
  if (opts.session.mode === "new") args.push("--session-id", opts.session.id);
  else if (opts.session.mode === "fork") args.push("--resume", opts.session.resumeId, "--fork-session");
  else args.push("--no-session-persistence");
  args.push(...opts.extraArgs);
  return args;
}

/** Web tools would otherwise prompt and be denied; approve the ones the settings enabled. */
function approved(tools: string[]): string[] {
  const list = tools.filter((t) => APPROVABLE.has(t));
  return list.length ? ["--allowedTools", list.join(",")] : [];
}

function killTree(pid: number | undefined) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {}
}

function runOnce<T>(o: RunClaudeOptions<T>, session: ClaudeSession): Promise<RunClaudeResult<T>> {
  const cfg = loadConfig().claude;
  const model = process.env.MFM_CLAUDE_MODEL || o.model || cfg.model;
  const effort = o.effort || cfg.effort;
  const timeoutSec = o.timeoutSec ?? cfg.timeoutSec;
  const args = buildArgs({
    model,
    effort,
    tools: o.tools,
    schemaJson: jsonSchemaFor(o.schema),
    appendSystemPrompt: o.appendSystemPrompt,
    session,
    extraArgs: cfg.extraArgs,
  });

  return new Promise<RunClaudeResult<T>>((resolve, reject) => {
    if (o.signal?.aborted) {
      reject(new ClaudeRunError("aborted", "aborted"));
      return;
    }
    let settled = false;
    let sessionId = session.mode === "new" ? session.id : "";
    let stdoutBuf = "";
    let stderr = "";
    let result: Record<string, unknown> | null = null;
    let lastText = "";

    const child = spawn(cfg.bin, args, {
      cwd: o.cwd,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });

    const fail = (msg: string, reason: ClaudeRunError["reason"]) => {
      if (settled) return;
      settled = true;
      cleanup();
      const tail = stderr.trim().slice(-STDERR_TAIL);
      reject(new ClaudeRunError(tail ? `${msg}\n${tail}` : msg, reason));
    };

    let exited = false;
    let killing = false;
    child.once("close", () => (exited = true));
    /** kill the process tree, then fail once it has exited (so its cwd is released), capped at 5s */
    const killAndFail = (msg: string, reason: ClaudeRunError["reason"]) => {
      if (killing || settled) return;
      killing = true;
      killTree(child.pid);
      if (exited) return fail(msg, reason);
      const cap = setTimeout(() => fail(msg, reason), 5000);
      child.once("close", () => {
        clearTimeout(cap);
        fail(msg, reason);
      });
    };

    const timer = setTimeout(
      () => killAndFail(`Claude timed out after ${timeoutSec}s`, "timeout"),
      timeoutSec * 1000,
    );

    const onAbort = () => killAndFail("aborted", "aborted");
    o.signal?.addEventListener("abort", onAbort, { once: true });

    function cleanup() {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
    }

    const emit = (e: RunnerEvent) => {
      try {
        o.onEvent?.(e);
      } catch {}
    };

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return; // non-JSON noise
      }
      if (typeof msg.session_id === "string" && msg.session_id) sessionId = msg.session_id;
      switch (msg.type) {
        case "system":
          if (msg.subtype === "init") emit({ type: "activity", text: `${model} · 已启动` });
          break;
        case "assistant": {
          const message = msg.message as { content?: unknown } | undefined;
          const blocks = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : [];
          for (const b of blocks) {
            if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
              lastText = b.text;
              emit({ type: "delta", text: b.text });
            } else if (b.type === "tool_use" && typeof b.name === "string") {
              if (b.name === "StructuredOutput") continue;
              emit({
                type: "activity",
                text: describeTool(o.cwd, b.name, (b.input as Record<string, unknown>) ?? {}),
              });
            } else if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
              emit({ type: "activity", text: `… ${short(b.thinking, 100)}` });
            }
          }
          break;
        }
        case "result":
          result = msg;
          break;
      }
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutBuf += chunk;
      let nl: number;
      while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        handleLine(line);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL * 2);
    });

    child.on("error", (err) => fail(`Failed to start Claude (${cfg.bin}): ${err.message}`, "spawn"));

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      stdoutBuf = "";
      if (settled || killing) return;
      const r = result as Record<string, unknown> | null;
      if (!r) {
        fail(`Claude exited with code ${code} without a result`, "exit");
        return;
      }
      if (r.is_error || r.structured_output === undefined || r.structured_output === null) {
        const detail =
          typeof r.result === "string" && r.result ? r.result : lastText || String(r.subtype ?? "no structured output");
        fail(`Claude returned an error (${String(r.subtype ?? "error")}): ${short(detail, 600)}`, "result");
        return;
      }
      const parsed = o.schema.safeParse(r.structured_output);
      if (!parsed.success) {
        fail(`Claude output failed validation: ${short(z.prettifyError(parsed.error), 800)}`, "validation");
        return;
      }
      settled = true;
      cleanup();
      resolve({ output: parsed.data, sessionId });
    });

    child.stdin.on("error", () => {}); // EPIPE if the process dies early
    child.stdin.end(o.prompt, "utf8");
  });
}

/**
 * Run `claude -p` with a structured-output schema.
 * Forked sessions fall back once to a fresh, session-less run (prompts carry enough context).
 */
export async function runClaude<T>(opts: RunClaudeOptions<T>): Promise<RunClaudeResult<T>> {
  try {
    return await runOnce(opts, opts.session);
  } catch (err) {
    const reason = err instanceof ClaudeRunError ? err.reason : "exit";
    if (opts.session.mode !== "fork" || reason === "aborted" || reason === "timeout" || opts.signal?.aborted) {
      throw err;
    }
    opts.onEvent?.({ type: "activity", text: "会话恢复失败，重试中…" });
    return await runOnce(opts, { mode: "none" });
  }
}
