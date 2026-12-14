import { spawn } from "node:child_process";
import { z } from "zod";
import { buildUserArgs } from "@/lib/command";
import { partialStringField } from "@/lib/partialJson";
import {
  AgentRunError,
  DRAFT_INTERVAL_MS,
  encodeSessionId,
  jsonSchemaFor,
  killTree,
  normalizeSessionFor,
  rel,
  short,
  STDERR_TAIL,
  type AgentSession,
  type RunAgentOptions,
  type RunAgentResult,
  type RunnerEvent,
} from "../agent/types";
import { commandOptionsOf, loadConfig } from "../config";

export {
  AgentRunError as ClaudeRunError,
  type AgentSession as ClaudeSession,
  type RunAgentOptions as RunClaudeOptions,
  type RunAgentResult as RunClaudeResult,
  type RunnerEvent,
};

/** The tool Claude Code answers through when it is given --json-schema. */
const OUTPUT_TOOL = "StructuredOutput";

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

/**
 * MFM's own flags (print mode, streamed JSON with partial messages, schema output, plugin prompt, session) followed by the
 * user's flags from the settings, which decide model, effort, tools, permissions and the rest.
 */
function buildArgs(opts: {
  schemaJson: string;
  appendSystemPrompt: string;
  session: AgentSession;
  userArgs: string[];
}): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--json-schema",
    opts.schemaJson,
    "--append-system-prompt",
    opts.appendSystemPrompt,
  ];
  if (opts.session.mode === "new") args.push("--session-id", opts.session.id);
  else if (opts.session.mode === "resume") args.push("--resume", opts.session.id);
  else if (opts.session.mode === "fork") args.push("--resume", opts.session.resumeId, "--fork-session");
  else args.push("--no-session-persistence");
  args.push(...opts.userArgs);
  return args;
}

function runOnce<T>(o: RunAgentOptions<T>, session: AgentSession): Promise<RunAgentResult<T>> {
  const config = loadConfig();
  const cfg = config.claude;
  const timeoutSec = cfg.timeoutSec;

  return new Promise<RunAgentResult<T>>((resolve, reject) => {
    if (o.signal?.aborted) {
      reject(new AgentRunError("aborted", "aborted"));
      return;
    }
    let userArgs: string[];
    try {
      userArgs = buildUserArgs(commandOptionsOf(config));
    } catch (err) {
      reject(new AgentRunError(`设置里的命令参数有误：${(err as Error).message}`, "spawn"));
      return;
    }
    const args = buildArgs({
      schemaJson: jsonSchemaFor(o.schema),
      appendSystemPrompt: o.appendSystemPrompt,
      session,
      userArgs,
    });
    let settled = false;
    let rawSessionId = session.mode === "new" || session.mode === "resume" ? session.id : "";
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

    const fail = (msg: string, reason: AgentRunError["reason"]) => {
      if (settled) return;
      settled = true;
      cleanup();
      const tail = stderr.trim().slice(-STDERR_TAIL);
      reject(new AgentRunError(tail ? `${msg}\n${tail}` : msg, reason));
    };

    let exited = false;
    let killing = false;
    child.once("close", () => (exited = true));
    /** kill the process tree, then fail once it has exited (so its cwd is released), capped at 5s */
    const killAndFail = (msg: string, reason: AgentRunError["reason"]) => {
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
      clearTimeout(draftTimer);
      o.signal?.removeEventListener("abort", onAbort);
    }

    const emit = (e: RunnerEvent) => {
      try {
        o.onEvent?.(e);
      } catch {}
    };

    // The structured output arrives as the input of a tool call, a fragment of JSON at a time. The
    // streamed field's text is read out of what has arrived so far and reported as it grows.
    let outputBlock = -1;
    let outputJson = "";
    let drafted = 0;
    let draftTimer: ReturnType<typeof setTimeout> | undefined;
    const flushDraft = () => {
      clearTimeout(draftTimer);
      draftTimer = undefined;
      if (!o.streamField) return;
      const text = partialStringField(outputJson, o.streamField);
      if (text === null || text.length <= drafted) return;
      emit({ type: "draft", text: text.slice(drafted) });
      drafted = text.length;
    };
    const handleStreamEvent = (event: Record<string, unknown>) => {
      const index = typeof event.index === "number" ? event.index : -1;
      if (event.type === "message_start") {
        // Block indexes start over with every message.
        flushDraft();
        outputBlock = -1;
      } else if (event.type === "content_block_start") {
        const block = event.content_block as { type?: string; name?: string } | undefined;
        if (block?.type !== "tool_use" || block.name !== OUTPUT_TOOL) return;
        // A second answer (after one the schema rejected) replaces the first.
        if (drafted > 0) emit({ type: "draft", text: "", reset: true });
        outputBlock = index;
        outputJson = "";
        drafted = 0;
      } else if (event.type === "content_block_delta" && index === outputBlock) {
        const delta = event.delta as { type?: string; partial_json?: string } | undefined;
        if (delta?.type !== "input_json_delta" || typeof delta.partial_json !== "string") return;
        outputJson += delta.partial_json;
        draftTimer ??= setTimeout(flushDraft, DRAFT_INTERVAL_MS);
      } else if (event.type === "content_block_stop" && index === outputBlock) {
        flushDraft();
        outputBlock = -1;
      }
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
      if (typeof msg.session_id === "string" && msg.session_id) rawSessionId = msg.session_id;
      switch (msg.type) {
        case "system":
          if (msg.subtype === "init") {
            const model = typeof msg.model === "string" ? msg.model : "Claude";
            emit({ type: "activity", text: `${model} · 已启动` });
          }
          break;
        case "assistant": {
          const message = msg.message as { content?: unknown } | undefined;
          const blocks = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : [];
          for (const b of blocks) {
            if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
              lastText = b.text;
              emit({ type: "delta", text: b.text });
            } else if (b.type === "tool_use" && typeof b.name === "string") {
              if (b.name === OUTPUT_TOOL) continue;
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
        case "stream_event":
          // Only the main conversation writes the answer; a subagent's stream is not it.
          if (o.streamField && !msg.parent_tool_use_id && msg.event && typeof msg.event === "object") {
            handleStreamEvent(msg.event as Record<string, unknown>);
          }
          break;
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
      flushDraft();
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
      resolve({
        output: parsed.data,
        sessionId: rawSessionId ? encodeSessionId("claude", rawSessionId) : "",
      });
    });

    child.stdin.on("error", () => {}); // EPIPE if the process dies early
    child.stdin.end(o.prompt, "utf8");
  });
}

/**
 * Run `claude -p` with a structured-output schema.
 * Forked/resumed sessions fall back once to a fresh, session-less run (prompts carry enough context).
 */
export async function runClaude<T>(opts: RunAgentOptions<T>): Promise<RunAgentResult<T>> {
  const normalized = normalizeSessionFor("claude", opts.session);
  try {
    return await runOnce(opts, normalized);
  } catch (err) {
    const reason = err instanceof AgentRunError ? err.reason : "exit";
    if (
      (normalized.mode !== "fork" && normalized.mode !== "resume") ||
      reason === "aborted" ||
      reason === "timeout" ||
      opts.signal?.aborted
    ) {
      throw err;
    }
    opts.onEvent?.({ type: "activity", text: "会话恢复失败，重试中…" });
    // Whatever the failed attempt had written is not the answer.
    if (opts.streamField) opts.onEvent?.({ type: "draft", text: "", reset: true });
    return await runOnce(opts, { mode: "none" });
  }
}
