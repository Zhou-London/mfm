import { runAgy } from "../agy/runner";
import { runClaude } from "../claude/runner";
import { loadConfig } from "../config";
import {
  AgentRunError,
  type AgentSession,
  type RunAgentOptions,
  type RunAgentResult,
  type RunnerEvent,
} from "./types";

export {
  AgentRunError,
  type AgentSession,
  type RunAgentOptions,
  type RunAgentResult,
  type RunnerEvent,
};

/** Dispatch a structured-output turn to the currently configured CLI agent (`agy` or `claude`). */
export function runAgent<T>(opts: RunAgentOptions<T>): Promise<RunAgentResult<T>> {
  const { agent } = loadConfig();
  return agent === "agy" ? runAgy(opts) : runClaude(opts);
}
