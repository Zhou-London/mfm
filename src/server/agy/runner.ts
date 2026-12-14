import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { buildAgyUserArgs } from "@/lib/command";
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
import { agyCommandOptionsOf, loadConfig } from "../config";

const AGY_JSON_RULE = [
  "## Antigravity CLI Structured Output",
  "Each user prompt ends with an `<output_schema>` JSON Schema block.",
  "- Only call read or web tools when genuinely needed (for example, to read learner materials explicitly listed in `<materials>`). Never call `finish`, file-writing tools, or shell commands.",
  "- Your final response MUST be **only** a single valid raw JSON object conforming to `<output_schema>` — do not wrap it in Markdown code fences (` ```json `) and do not write any prose before or after the JSON object.",
  "- Inside JSON string values, escape every literal backslash as `\\\\` (for example, LaTeX `\\\\frac`, `\\\\sum`, `\\\\pi`, `\\\\theta`, `\\\\dots`), newlines as `\\n`, and double quotes as `\\\"`.",
].join("\n");

/** Keep warm processes alive briefly so sequential multi-turn tasks (`outline` -> `audit`) skip cold startup. */
const WARM_IDLE_TTL_MS = 30_000;
const MAX_WARM_SESSIONS = 4;
const HEARTBEAT_INTERVAL_MS = 6_000;
const MAX_REPAIR_ATTEMPTS = 1;
const MAX_COMPACTIONS_PER_TURN = 2;
const MAX_IDENTICAL_TOOL_CALLS = 3;

interface ActiveTurnHandlers {
  onLine: (line: string) => void;
  onStderr: (chunk: string) => void;
  onClose: (code: number | null) => void;
  onError: (err: Error) => void;
}

interface WarmAgyWorker {
  child: ChildProcessWithoutNullStreams;
  cwd: string;
  argsKey: string;
  conversationId: string;
  stdoutBuf: string;
  stderr: string;
  busy: boolean;
  closed: boolean;
  active: ActiveTurnHandlers | null;
  idleTimer?: ReturnType<typeof setTimeout>;
  closedPromise: Promise<void>;
}

const g = globalThis as unknown as { __mfmAgyPool?: Map<string, WarmAgyWorker> };
const warmPool: Map<string, WarmAgyWorker> = (g.__mfmAgyPool ??= new Map());

function disposeWarmWorker(w: WarmAgyWorker, forceKill = false) {
  if (w.idleTimer) {
    clearTimeout(w.idleTimer);
    w.idleTimer = undefined;
  }
  if (w.conversationId && warmPool.get(w.conversationId) === w) {
    warmPool.delete(w.conversationId);
  }
  if (w.closed) return;
  if (forceKill) {
    w.closed = true;
    killTree(w.child.pid);
    return;
  }
  try {
    w.child.stdin.end();
  } catch {}
  const forceTimer = setTimeout(() => {
    if (!w.closed) killTree(w.child.pid);
  }, 3_000);
  forceTimer.unref?.();
  void w.closedPromise.finally(() => clearTimeout(forceTimer));
}

function parkWarmWorker(w: WarmAgyWorker) {
  if (w.closed || !w.conversationId) {
    disposeWarmWorker(w, false);
    return;
  }
  w.busy = false;
  w.active = null;
  if (w.idleTimer) clearTimeout(w.idleTimer);

  const prev = warmPool.get(w.conversationId);
  if (prev && prev !== w) disposeWarmWorker(prev, false);
  warmPool.set(w.conversationId, w);

  while (warmPool.size > MAX_WARM_SESSIONS) {
    const oldestKey = warmPool.keys().next().value;
    if (!oldestKey) break;
    const oldest = warmPool.get(oldestKey);
    warmPool.delete(oldestKey);
    if (oldest && !oldest.busy) disposeWarmWorker(oldest, false);
  }

  w.idleTimer = setTimeout(() => disposeWarmWorker(w, false), WARM_IDLE_TTL_MS);
  w.idleTimer.unref?.();
}

/**
 * Close any warm idle `agy` processes whose working directory is inside `dir` (so Windows releases
 * directory handles before `deleteMap` or `regenerateMap` removes files).
 */
export async function closeWarmAgyForDir(dir: string): Promise<void> {
  const target = path.resolve(dir).toLowerCase();
  const closing: Promise<void>[] = [];
  for (const w of [...warmPool.values()]) {
    const cur = path.resolve(w.cwd).toLowerCase();
    if (cur === target || cur.startsWith(`${target}${path.sep}`)) {
      disposeWarmWorker(w, true);
      closing.push(w.closedPromise);
    }
  }
  if (closing.length > 0) {
    await Promise.race([
      Promise.allSettled(closing),
      new Promise<void>((r) => setTimeout(r, 3_000)),
    ]);
  }
}

/**
 * Resolve `agy` executable. If `bin` is bare (`"agy"`) and the server process inherited a PATH without the
 * user-level Antigravity bin directory, check the standard per-user install locations before giving up.
 */
function resolveAgyBin(bin: string): string {
  if (bin.includes("/") || bin.includes("\\") || path.isAbsolute(bin)) return bin;
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [""];
  for (const dir of dirs) {
    if (fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, bin))) return bin;
    for (const ext of exts) {
      if (fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, `${bin}${ext}`))) return bin;
    }
  }
  const candidates =
    process.platform === "win32"
      ? [
          path.join(
            process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
            "agy",
            "bin",
            "agy.exe",
          ),
        ]
      : [
          path.join(os.homedir(), ".local", "bin", "agy"),
          path.join(os.homedir(), ".agy", "bin", "agy"),
        ];
  for (const c of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ c)) return c;
  }
  return bin;
}

/**
 * Write MFM's system prompt to `<cwd>/.agents/AGENTS.md`, which `agy` automatically loads as an
 * `always_on` workspace rule on every turn without cluttering the map's top-level files.
 */
function ensureAgyRules(cwd: string, systemPrompt: string) {
  const dir = path.join(cwd, ".agents");
  const file = path.join(dir, "AGENTS.md");
  const content = `${systemPrompt.trim()}\n\n${AGY_JSON_RULE}\n`;
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) return;
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, file);
}

/** Human-readable one-liner for an `agy` tool step. */
function describeAgyTool(cwd: string, name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "read_file":
    case "view_file": {
      const target = input.Path ?? input.AbsolutePath ?? input.file_path;
      const range =
        input.StartLine && input.EndLine ? ` (L${input.StartLine}-${input.EndLine})` : "";
      return `Read ${rel(cwd, target)}${range}`;
    }
    case "list_dir":
      return `ListDir ${rel(cwd, input.DirectoryPath ?? input.Path) || "."}`;
    case "find_by_name": {
      const dir = input.SearchDirectory ? ` in ${rel(cwd, input.SearchDirectory)}` : "";
      return `Find ${String(input.Pattern ?? "*")}${dir}`;
    }
    case "grep_search": {
      const p = input.SearchPath ? ` in ${rel(cwd, input.SearchPath)}` : "";
      return `Grep "${short(String(input.Query ?? input.pattern ?? ""), 60)}"${p}`;
    }
    case "search_web":
      return `WebSearch "${short(String(input.query ?? input.Query ?? ""), 80)}"`;
    case "read_url_content":
      return `WebFetch ${String(input.Url ?? input.url ?? "")}`;
    case "run_command":
      return `Run ${short(String(input.CommandLine ?? input.command ?? ""), 80)}`;
    default: {
      let arg = "";
      try {
        arg = JSON.stringify(input);
      } catch {}
      return short(`${name} ${arg}`);
    }
  }
}

/** Strip an optional leading ```json fence while a streamed response is still arriving. */
function stripFencePrefix(s: string): string {
  const t = s.trimStart();
  if (!t.startsWith("```")) return t;
  const nl = t.indexOf("\n");
  return nl >= 0 ? t.slice(nl + 1).trimStart() : "";
}

function stripCompleteFence(s: string): string {
  let t = s.trim();
  if (t.startsWith("```")) {
    const nl = t.indexOf("\n");
    t = nl >= 0 ? t.slice(nl + 1) : "";
    if (t.endsWith("```")) t = t.slice(0, -3);
  }
  return t.trim();
}

/** Find the outermost `{ ... }` JSON object if surrounding prose leaked before or after it. */
function extractFirstJsonObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return s.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Double stray unescaped backslashes inside JSON string literals (e.g. `\sum` or `\pi` in LaTeX)
 * when `JSON.parse` fails on raw model output.
 */
function repairInvalidJsonEscapes(s: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (ch === "\\") {
      const next = s[i + 1];
      if (next === undefined) {
        out += "\\\\";
        continue;
      }
      if (next === '"' || next === "\\" || next === "/" || next === "b" || next === "f" || next === "n" || next === "r" || next === "t") {
        out += ch + next;
        i++;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
        out += s.slice(i, i + 6);
        i += 5;
        continue;
      }
      // Invalid escape (such as `\sum`, `\lambda`, `\cdot`): escape the backslash itself.
      out += "\\\\";
      continue;
    }
    out += ch;
  }
  return out;
}

function tryParseJsonObject(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const stripped = stripCompleteFence(raw);
  const candidates: string[] = [];
  if (stripped) candidates.push(stripped);
  const extracted = extractFirstJsonObject(stripped);
  if (extracted && extracted !== stripped) candidates.push(extracted);

  let lastErr = "empty response";
  for (const cand of candidates) {
    try {
      return { ok: true, value: JSON.parse(cand) };
    } catch (err) {
      lastErr = (err as Error).message;
      try {
        return { ok: true, value: JSON.parse(repairInvalidJsonEscapes(cand)) };
      } catch (err2) {
        lastErr = (err2 as Error).message;
      }
    }
  }
  return { ok: false, error: lastErr };
}

function formatTurnPrompt(prompt: string, schemaJson: string): string {
  return [
    prompt.trim(),
    "",
    "<output_schema>",
    schemaJson,
    "</output_schema>",
    "Respond ONLY with a single valid raw JSON object matching `<output_schema>` (no ```json code fences, no prose outside the JSON object; escape every literal `\\` inside JSON strings as `\\\\`).",
  ].join("\n");
}

function buildArgs(opts: { session: AgentSession; userArgs: string[] }): string[] {
  const args = ["--input-format", "stream-json", "--output-format", "stream-json"];
  if (opts.session.mode === "resume" && opts.session.id) {
    args.push("--conversation", opts.session.id);
  }
  args.push(...opts.userArgs);
  return args;
}

function spawnWarmWorker(
  bin: string,
  args: string[],
  cwd: string,
  argsKey: string,
  initialConversationId: string,
): WarmAgyWorker {
  const child = spawn(/*turbopackIgnore: true*/ bin, args, {
    cwd,
    windowsHide: true,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env },
  });

  let markClosed = () => {};
  const closedPromise = new Promise<void>((r) => (markClosed = r));

  const worker: WarmAgyWorker = {
    child,
    cwd,
    argsKey,
    conversationId: initialConversationId,
    stdoutBuf: "",
    stderr: "",
    busy: true,
    closed: false,
    active: null,
    closedPromise,
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    worker.stdoutBuf += chunk;
    let nl: number;
    while ((nl = worker.stdoutBuf.indexOf("\n")) >= 0) {
      const line = worker.stdoutBuf.slice(0, nl);
      worker.stdoutBuf = worker.stdoutBuf.slice(nl + 1);
      worker.active?.onLine(line);
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    worker.stderr = (worker.stderr + chunk).slice(-STDERR_TAIL * 2);
    worker.active?.onStderr(chunk);
  });

  child.on("error", (err) => {
    worker.closed = true;
    markClosed();
    if (worker.conversationId && warmPool.get(worker.conversationId) === worker) {
      warmPool.delete(worker.conversationId);
    }
    worker.active?.onError(err);
  });

  child.on("close", (code) => {
    if (worker.stdoutBuf.trim()) {
      const rest = worker.stdoutBuf;
      worker.stdoutBuf = "";
      worker.active?.onLine(rest);
    }
    worker.closed = true;
    markClosed();
    if (worker.conversationId && warmPool.get(worker.conversationId) === worker) {
      warmPool.delete(worker.conversationId);
    }
    worker.active?.onClose(code);
  });

  child.stdin.on("error", () => {}); // EPIPE if the process exits early
  return worker;
}

function takeWarmWorker(session: AgentSession, cwd: string, argsKey: string): WarmAgyWorker | null {
  if (session.mode !== "resume" || !session.id) return null;
  const w = warmPool.get(session.id);
  if (!w) return null;
  if (w.closed || w.busy || path.resolve(w.cwd) !== path.resolve(cwd) || w.argsKey !== argsKey) {
    return null;
  }
  warmPool.delete(session.id);
  if (w.idleTimer) {
    clearTimeout(w.idleTimer);
    w.idleTimer = undefined;
  }
  w.busy = true;
  return w;
}

function runOnce<T>(o: RunAgentOptions<T>, session: AgentSession): Promise<RunAgentResult<T>> {
  const config = loadConfig();
  const cfg = config.agy;
  const timeoutSec = cfg.timeoutSec;

  return new Promise<RunAgentResult<T>>((resolve, reject) => {
    if (o.signal?.aborted) {
      reject(new AgentRunError("aborted", "aborted"));
      return;
    }
    let userArgs: string[];
    try {
      userArgs = buildAgyUserArgs(agyCommandOptionsOf(config));
    } catch (err) {
      reject(new AgentRunError(`设置里的命令参数有误：${(err as Error).message}`, "spawn"));
      return;
    }
    try {
      ensureAgyRules(o.cwd, o.appendSystemPrompt);
    } catch (err) {
      reject(new AgentRunError(`无法写入 agy 规则文件：${(err as Error).message}`, "spawn"));
      return;
    }

    const bin = resolveAgyBin(cfg.bin);
    const schemaJson = jsonSchemaFor(o.schema);
    const argsKey = JSON.stringify([bin, userArgs, o.appendSystemPrompt]);

    const emit = (e: RunnerEvent) => {
      try {
        o.onEvent?.(e);
      } catch {}
    };

    const reused = takeWarmWorker(session, o.cwd, argsKey);
    const worker =
      reused ??
      spawnWarmWorker(
        bin,
        buildArgs({ session, userArgs }),
        o.cwd,
        argsKey,
        session.mode === "resume" ? session.id : "",
      );

    if (reused) {
      emit({ type: "activity", text: "复用热会话 · 继续执行" });
    }

    let settled = false;
    let killing = false;
    let repairAttempts = 0;
    let turnStartedAt = Date.now();
    let lastActivityAt = Date.now();

    let responseStep = -1;
    let responseBuf = "";
    let lastText = "";
    let lastFinishOutput: unknown = undefined;
    let drafted = 0;
    let draftTimer: ReturnType<typeof setTimeout> | undefined;
    const seenToolSteps = new Set<number>();
    const announcedItems = new Set<string>();
    const toolCallCounts = new Map<string, number>();
    let compactionCount = 0;

    const resetTurnStreamState = () => {
      responseStep = -1;
      responseBuf = "";
      lastText = "";
      lastFinishOutput = undefined;
      drafted = 0;
      compactionCount = 0;
      toolCallCounts.clear();
      turnStartedAt = Date.now();
      lastActivityAt = Date.now();
    };

    const heartbeat = setInterval(() => {
      if (settled || killing) return;
      if (responseBuf.length > 0) return;
      if (Date.now() - lastActivityAt < HEARTBEAT_INTERVAL_MS - 500) return;
      const elapsedSec = Math.round((Date.now() - turnStartedAt) / 1000);
      emit({ type: "activity", text: `思考与规划中… ${elapsedSec}s` });
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();

    function cleanup() {
      clearTimeout(timer);
      clearTimeout(draftTimer);
      clearInterval(heartbeat);
      o.signal?.removeEventListener("abort", onAbort);
    }

    const fail = (msg: string, reason: AgentRunError["reason"]) => {
      if (settled) return;
      settled = true;
      worker.active = null;
      cleanup();
      disposeWarmWorker(worker, true);
      const tail = worker.stderr.trim().slice(-STDERR_TAIL);
      reject(new AgentRunError(tail ? `${msg}\n${tail}` : msg, reason));
    };

    const killAndFail = (msg: string, reason: AgentRunError["reason"]) => {
      if (killing || settled) return;
      killing = true;
      disposeWarmWorker(worker, true);
      if (worker.closed) return fail(msg, reason);
      const cap = setTimeout(() => fail(msg, reason), 5_000);
      void worker.closedPromise.finally(() => {
        clearTimeout(cap);
        fail(msg, reason);
      });
    };

    const timer = setTimeout(
      () => killAndFail(`Antigravity CLI timed out after ${timeoutSec}s`, "timeout"),
      timeoutSec * 1000,
    );

    const onAbort = () => killAndFail("aborted", "aborted");
    o.signal?.addEventListener("abort", onAbort, { once: true });

    const flushDraft = () => {
      clearTimeout(draftTimer);
      draftTimer = undefined;
      if (!o.streamField) return;
      const stripped = stripFencePrefix(responseBuf);
      if (!stripped.startsWith("{")) return;
      const text = partialStringField(stripped, o.streamField);
      if (text === null || text.length <= drafted) return;
      emit({ type: "draft", text: text.slice(drafted) });
      drafted = text.length;
    };

    /** Surface live progress lines as nodes or quiz cards stream inside structured JSON. */
    const scanProgressItems = () => {
      if (o.streamField) return;
      const re = /"(?:title|question)"\s*:\s*"((?:\\.|[^"\\]){1,120})"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(responseBuf)) !== null) {
        const rawVal = m[1];
        if (announcedItems.has(rawVal)) continue;
        announcedItems.add(rawVal);
        let decoded = rawVal;
        try {
          decoded = JSON.parse(`"${rawVal}"`) as string;
        } catch {}
        const clean = decoded.trim();
        if (clean) emit({ type: "activity", text: `构建 · ${short(clean, 56)}` });
      }
    };

    const sendUserPrompt = (content: string) => {
      const payload = JSON.stringify({ event: "user", message: { content } });
      worker.child.stdin.write(`${payload}\n`, "utf8");
    };

    const requestRepairOrFail = (validationDetail: string, fallbackReason: AgentRunError["reason"]) => {
      if (repairAttempts < MAX_REPAIR_ATTEMPTS && !worker.closed && !killing && !o.signal?.aborted) {
        repairAttempts++;
        emit({ type: "activity", text: "输出格式自动修正中…" });
        if (o.streamField && drafted > 0) {
          emit({ type: "draft", text: "", reset: true });
        }
        resetTurnStreamState();
        sendUserPrompt(
          [
            "Your previous response did not match the required JSON format or schema:",
            validationDetail,
            "",
            "<output_schema>",
            schemaJson,
            "</output_schema>",
            "Respond ONLY with the corrected single raw JSON object matching `<output_schema>` (no ```json code fences, no prose; escape every literal `\\` inside JSON strings as `\\\\`).",
          ].join("\n"),
        );
        return;
      }
      fail(validationDetail, fallbackReason);
    };

    const handleResult = (r: Record<string, unknown>) => {
      flushDraft();
      if (settled || killing) return;

      const status = typeof r.status === "string" ? r.status : "";
      if (status !== "SUCCESS") {
        const detail =
          (typeof r.error === "string" && r.error) ||
          (typeof r.response === "string" && r.response) ||
          lastText ||
          status ||
          "error";
        fail(`Antigravity CLI returned ${status || "ERROR"}: ${short(detail, 600)}`, "result");
        return;
      }

      let rawOutput: unknown = r.structured_output ?? lastFinishOutput;
      let parseErrDetail = "";
      if (rawOutput === undefined || rawOutput === null) {
        const text =
          (typeof r.response === "string" && r.response.trim()) ||
          lastText.trim();
        if (text) {
          const parsedJson = tryParseJsonObject(text);
          if (parsedJson.ok) rawOutput = parsedJson.value;
          else parseErrDetail = parsedJson.error;
        }
      }

      if (rawOutput === undefined || rawOutput === null) {
        const sample = (typeof r.response === "string" && r.response) || lastText || "empty output";
        requestRepairOrFail(
          `Antigravity CLI returned invalid JSON (${parseErrDetail || "no JSON object"}): ${short(sample, 400)}`,
          "result",
        );
        return;
      }

      const validated = o.schema.safeParse(rawOutput);
      if (!validated.success) {
        requestRepairOrFail(
          `Antigravity CLI output failed validation: ${short(z.prettifyError(validated.error), 800)}`,
          "validation",
        );
        return;
      }

      settled = true;
      cleanup();
      const convId = worker.conversationId;
      parkWarmWorker(worker);
      resolve({
        output: validated.data,
        sessionId: convId ? encodeSessionId("agy", convId) : "",
      });
    };

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (typeof msg.conversation_id === "string" && msg.conversation_id) {
        worker.conversationId = msg.conversation_id;
      }

      switch (msg.event) {
        case "init": {
          lastActivityAt = Date.now();
          const init = (msg.init as Record<string, unknown> | undefined) ?? {};
          const model = typeof init.model === "string" && init.model ? init.model : "Antigravity";
          emit({ type: "activity", text: `${model} · 已启动` });
          break;
        }
        case "step_update": {
          const su = (msg.step_update as Record<string, unknown> | undefined) ?? {};
          if (typeof su.conversation_id === "string" && su.conversation_id) {
            worker.conversationId = su.conversation_id;
          }
          const stepIndex = typeof su.step_index === "number" ? su.step_index : -1;
          const stepType = typeof su.step_type === "string" ? su.step_type : "";

          if (stepType === "checkpoint") {
            compactionCount++;
            lastActivityAt = Date.now();
            emit({ type: "activity", text: "上下文整理中…" });
            if (compactionCount >= MAX_COMPACTIONS_PER_TURN) {
              killAndFail(
                "材料体积过大触发了 Antigravity CLI 连续上下文压缩循环，请精简附件大小后重试",
                "result",
              );
            }
            break;
          }

          if (stepType === "tool") {
            lastActivityAt = Date.now();
            const info = (su.tool_info as Record<string, unknown> | undefined) ?? {};
            const name =
              typeof su.tool_name === "string" && su.tool_name
                ? su.tool_name
                : typeof info.name === "string" && info.name
                  ? info.name
                  : "tool";
            const params = (info.parameters as Record<string, unknown> | undefined) ?? {};
            if (name === "finish") {
              if (Object.keys(params).length > 0) lastFinishOutput = params;
              break;
            }
            if (stepIndex < 0 || !seenToolSteps.has(stepIndex)) {
              if (stepIndex >= 0) seenToolSteps.add(stepIndex);
              let sig = name;
              try {
                sig = `${name}:${JSON.stringify(params)}`;
              } catch {}
              const count = (toolCallCounts.get(sig) ?? 0) + 1;
              toolCallCounts.set(sig, count);
              emit({ type: "activity", text: describeAgyTool(o.cwd, name, params) });
              if (count >= MAX_IDENTICAL_TOOL_CALLS) {
                killAndFail(
                  `Antigravity CLI 重复调用同一工具（${describeAgyTool(o.cwd, name, params)}）陷入循环，已中止`,
                  "result",
                );
              }
            }
          } else if (su.subagent_info && typeof su.subagent_info === "object") {
            lastActivityAt = Date.now();
            if (stepIndex < 0 || !seenToolSteps.has(stepIndex)) {
              if (stepIndex >= 0) seenToolSteps.add(stepIndex);
              const sub = su.subagent_info as { subagents?: { role?: string; type_name?: string }[] };
              const first = sub.subagents?.[0];
              const label = first?.role || first?.type_name || "subagent";
              emit({ type: "activity", text: `Subagent · ${short(label, 80)}` });
            }
          } else if (stepType === "agent_response" && typeof su.text_delta === "string" && su.text_delta) {
            lastActivityAt = Date.now();
            if (stepIndex !== responseStep) {
              flushDraft();
              if (drafted > 0) emit({ type: "draft", text: "", reset: true });
              responseStep = stepIndex;
              responseBuf = "";
              drafted = 0;
            }
            responseBuf += su.text_delta;
            lastText = responseBuf;
            const stripped = stripFencePrefix(responseBuf);
            if (stripped.startsWith("{")) {
              if (o.streamField) {
                draftTimer ??= setTimeout(flushDraft, DRAFT_INTERVAL_MS);
              } else {
                scanProgressItems();
              }
            } else if (!responseBuf.trimStart().startsWith("`") && stripped.length > 0) {
              emit({ type: "delta", text: su.text_delta });
            }
          }
          break;
        }
        case "result": {
          const r = (msg.result as Record<string, unknown> | undefined) ?? null;
          if (r && typeof r.conversation_id === "string" && r.conversation_id) {
            worker.conversationId = r.conversation_id;
          }
          if (r) handleResult(r);
          break;
        }
        default:
          if (typeof msg.status === "string") {
            handleResult(msg);
          }
          break;
      }
    };

    worker.active = {
      onLine: handleLine,
      onStderr: () => {},
      onError: (err) => fail(`Failed to start Antigravity CLI (${cfg.bin}): ${err.message}`, "spawn"),
      onClose: (code) => {
        flushDraft();
        if (!settled && !killing) {
          fail(`Antigravity CLI exited with code ${code} without a result`, "exit");
        }
      },
    };

    sendUserPrompt(formatTurnPrompt(o.prompt, schemaJson));
  });
}

/**
 * Run `agy` in headless `stream-json` mode with schema validation, live progress streaming, and warm
 * multi-turn process reuse (`outline` -> `audit`). Resumed conversations fall back once to a fresh run
 * if the stored conversation is no longer available.
 */
export async function runAgy<T>(opts: RunAgentOptions<T>): Promise<RunAgentResult<T>> {
  const normalized = normalizeSessionFor("agy", opts.session);
  try {
    return await runOnce(opts, normalized);
  } catch (err) {
    const reason = err instanceof AgentRunError ? err.reason : "exit";
    if (normalized.mode !== "resume" || reason === "aborted" || reason === "timeout" || opts.signal?.aborted) {
      throw err;
    }
    opts.onEvent?.({ type: "activity", text: "会话恢复失败，重试中…" });
    if (opts.streamField) opts.onEvent?.({ type: "draft", text: "", reset: true });
    return await runOnce(opts, { mode: "none" });
  }
}
