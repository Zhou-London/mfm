import { z } from "zod";
import { AGY_RESERVED_FLAGS, CLAUDE_RESERVED_FLAGS, parseUserArgs } from "@/lib/args";

/**
 * The CLI commands MFM runs (`agy` or `claude`). The options below are their user-editable flags;
 * buildAgyUserArgs / buildUserArgs turn them into arguments, used both by the runners and by the settings preview.
 */

export const AGENT_KINDS = ["agy", "claude"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/* ---------- Claude Code (`claude`) ---------- */

export const MODEL_CHOICES = ["sonnet", "opus", "haiku", "fable"] as const;
export const EFFORT_CHOICES = ["low", "medium", "high", "xhigh", "max"] as const;
export const PERMISSION_MODE_CHOICES = ["default", "acceptEdits", "auto", "dontAsk", "plan", "bypassPermissions"] as const;
export const PERMISSION_PROMPT_CHOICES = ["none", "host"] as const;
export const TOOL_CHOICES = ["Read", "Glob", "Grep", "WebSearch", "WebFetch", "Bash", "Edit", "Write"] as const;
/** Tools that ask for permission; with --permission-prompts none they need --allowedTools to run at all. */
export const NEEDS_APPROVAL: ReadonlySet<string> = new Set(["WebSearch", "WebFetch", "Bash", "Edit", "Write"]);

export const commandOptions = z.object({
  /** "" = flag omitted */
  model: z.string().trim().max(200),
  fallbackModel: z.string().trim().max(200),
  effort: z.enum(["", ...EFFORT_CHOICES]),
  permissionMode: z.enum(["", ...PERMISSION_MODE_CHOICES]),
  permissionPrompts: z.enum(PERMISSION_PROMPT_CHOICES),
  /** empty = no tools (`--tools ""`) */
  tools: z.array(z.string().trim().min(1)),
  /** empty = flag omitted */
  allowedTools: z.array(z.string().trim().min(1)),
  addDir: z.string().trim().max(2000),
  /** null = flag omitted */
  maxBudgetUsd: z.number().positive().max(10_000).nullable(),
  strictMcpConfig: z.boolean(),
  disableSlashCommands: z.boolean(),
  /** anything else, appended as written */
  extra: z.string().max(4000),
});
export type CommandOptions = z.infer<typeof commandOptions>;

export const DEFAULT_OPTIONS: CommandOptions = {
  model: "sonnet",
  fallbackModel: "",
  effort: "medium",
  permissionMode: "",
  permissionPrompts: "none",
  tools: ["Read", "Glob", "Grep"],
  allowedTools: [],
  addDir: "",
  maxBudgetUsd: null,
  strictMcpConfig: true,
  disableSlashCommands: true,
  extra: "",
};

/** Arguments from the Claude options, in a fixed order. Throws a readable message if `extra` is invalid. */
export function buildUserArgs(o: CommandOptions): string[] {
  const args: string[] = [];
  if (o.model) args.push("--model", o.model);
  if (o.fallbackModel) args.push("--fallback-model", o.fallbackModel);
  if (o.effort) args.push("--effort", o.effort);
  if (o.permissionMode) args.push("--permission-mode", o.permissionMode);
  args.push("--permission-prompts", o.permissionPrompts);
  args.push("--tools", o.tools.join(","));
  if (o.allowedTools.length) args.push("--allowedTools", o.allowedTools.join(","));
  if (o.addDir) args.push("--add-dir", o.addDir);
  if (o.maxBudgetUsd !== null) args.push("--max-budget-usd", String(o.maxBudgetUsd));
  if (o.strictMcpConfig) args.push("--strict-mcp-config");
  if (o.disableSlashCommands) args.push("--disable-slash-commands");
  args.push(...parseUserArgs(o.extra, CLAUDE_RESERVED_FLAGS));
  return args;
}

/** MFM's own part of the `claude` command, with placeholders for the long values, for display. */
export const MFM_ARGS_PREVIEW = [
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--json-schema",
  "<输出结构>",
  "--append-system-prompt",
  "<系统提示词>",
  "--session-id",
  "<会话>",
];

/* ---------- Antigravity CLI (`agy`) ---------- */

export const AGY_MODEL_CHOICES = [
  "gemini-4-carbon-high",
  "gemini-4-carbon-medium",
  "gemini-4-carbon-low",
  "gemini-4-neon-xhigh",
  "gemini-4-neon-high",
  "gemini-4-neon-medium",
  "gemini-4-neon-low",
  "gemini-4-hydrogen-xhigh",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-low",
  "gemini-pro-orchestrator",
  "gemini-pro-orchestrator-neon",
  "gemini-pro-orchestrator-argon",
  "claude-opus-5-5-high",
  "claude-opus-5-5-medium",
  "claude-opus-5-5-low",
  "claude-sonnet-5-5-high",
  "claude-sonnet-5-5-medium",
  "claude-sonnet-5-5-low",
] as const;

export const AGY_MODE_CHOICES = ["auto", "accept-edits", "plan"] as const;
export const AGY_TOOL_PERMISSION_CHOICES = ["request-review", "proceed-in-sandbox", "always-proceed", "strict"] as const;
/** Optional permission actions beyond workspace file reads (`read_file` in the map directory is always allowed). */
export const AGY_PERMISSION_CHOICES = ["read_url", "command", "write_file", "mcp"] as const;
export type AgyPermissionAction = (typeof AGY_PERMISSION_CHOICES)[number];

export const agyCommandOptions = z.object({
  /** "" = flag omitted (uses agy's configured default model) */
  model: z.string().trim().max(200),
  effort: z.enum(["", ...EFFORT_CHOICES]),
  /** "" = flag omitted */
  agent: z.string().trim().max(200),
  mode: z.enum(["", ...AGY_MODE_CHOICES]),
  toolPermission: z.enum(["", ...AGY_TOOL_PERMISSION_CHOICES]),
  /** Permission actions allowed for the session; omitted ones are denied via `--settings` */
  allowedPermissions: z.array(z.enum(AGY_PERMISSION_CHOICES)),
  sandbox: z.boolean(),
  dangerouslySkipPermissions: z.boolean(),
  addDir: z.string().trim().max(2000),
  disableSlashCommands: z.boolean(),
  /** anything else, appended as written */
  extra: z.string().max(4000),
});
export type AgyCommandOptions = z.infer<typeof agyCommandOptions>;

export const DEFAULT_AGY_OPTIONS: AgyCommandOptions = {
  model: "gemini-4-carbon-low",
  effort: "",
  agent: "",
  mode: "auto",
  toolPermission: "",
  allowedPermissions: ["read_url"],
  sandbox: false,
  dangerouslySkipPermissions: false,
  addDir: "",
  disableSlashCommands: true,
  extra: "",
};

/** Build ephemeral session `--settings` JSON object for `agy` (never saved to global settings.json). */
export function buildAgySessionSettings(o: AgyCommandOptions): Record<string, unknown> | null {
  const enabled = new Set(o.allowedPermissions);
  const allow: string[] = [];
  const deny: string[] = [];

  if (enabled.has("read_url")) allow.push("read_url(*)");
  else deny.push("read_url(*)", "execute_url(*)");

  if (!enabled.has("command")) deny.push("command(*)");
  if (!enabled.has("write_file")) deny.push("write_file(*)");
  if (!enabled.has("mcp")) deny.push("mcp(*)");

  const settings: Record<string, unknown> = {};
  if (o.toolPermission) settings.toolPermission = o.toolPermission;
  if (allow.length || deny.length) {
    const permissions: Record<string, string[]> = {};
    if (allow.length) permissions.allow = allow;
    if (deny.length) permissions.deny = deny;
    settings.permissions = permissions;
  }
  return Object.keys(settings).length ? settings : null;
}

/** Arguments from the `agy` options, in a fixed order. Throws a readable message if `extra` is invalid. */
export function buildAgyUserArgs(o: AgyCommandOptions): string[] {
  const args: string[] = [];
  if (o.model) args.push("--model", o.model);
  if (o.effort) args.push("--effort", o.effort);
  if (o.agent) args.push("--agent", o.agent);
  if (o.mode) args.push("--mode", o.mode);
  if (o.sandbox) args.push("--sandbox");
  if (o.dangerouslySkipPermissions) args.push("--dangerously-skip-permissions");
  if (o.addDir) args.push("--add-dir", o.addDir);
  if (o.disableSlashCommands) args.push("--disable-slash-commands");
  const settings = buildAgySessionSettings(o);
  if (settings) args.push("--settings", JSON.stringify(settings));
  args.push(...parseUserArgs(o.extra, AGY_RESERVED_FLAGS));
  return args;
}

/** MFM's own part of the `agy` command, with placeholders for the long values, for display. */
export const AGY_MFM_ARGS_PREVIEW = [
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--conversation",
  "<会话>",
];

/** Quote an argument for display the way it is typed on Windows: quotes only when needed, `\` stays literal. */
export function quoteArg(a: string): string {
  if (a === "") return '""';
  if (/^[\w@%+=:,./\\\-\u0080-\uffff]+$/.test(a)) return a;
  return `"${a.replace(/"/g, '\\"')}"`;
}
