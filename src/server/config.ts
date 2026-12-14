import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import {
  AGENT_KINDS,
  agyCommandOptions,
  commandOptions,
  DEFAULT_AGY_OPTIONS,
  DEFAULT_OPTIONS,
  type AgyCommandOptions,
  type CommandOptions,
} from "@/lib/command";
import { PROMPT_NAMES, type PromptName } from "@/lib/contracts";

const ROOT = process.cwd();
export const CONFIG_DIR = path.join(ROOT, "config");
export const CONFIG_FILE = path.join(CONFIG_DIR, "mfm.config.json");
/** Shipped copies of the prompts, used to reset edited ones. */
export const DEFAULT_PROMPTS_DIR = path.join(CONFIG_DIR, "defaults", "prompts");

const configSchema = z.object({
  agent: z.enum(AGENT_KINDS).default("agy"),
  claude: z
    .object({
      bin: z.string().default("claude"),
      timeoutSec: z.number().positive().default(900),
      /** the user-editable flags of the `claude -p` command (see lib/command) */
      options: z.record(z.string(), z.unknown()).default({}),
    })
    .prefault({}),
  agy: z
    .object({
      bin: z.string().default("agy"),
      timeoutSec: z.number().positive().default(900),
      /** the user-editable flags of the `agy` command (see lib/command) */
      options: z.record(z.string(), z.unknown()).default({}),
    })
    .prefault({}),
  dataDir: z.string().default("data"),
});
export type MfmConfig = z.infer<typeof configSchema>;

/** Re-read on every call so edits apply without restarting. */
export function loadConfig(): MfmConfig {
  let raw: unknown = {};
  if (fs.existsSync(CONFIG_FILE)) {
    raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  }
  return configSchema.parse(raw);
}

/** Stored Claude command options; a missing or invalid field falls back to its default. */
export function commandOptionsOf(cfg: MfmConfig = loadConfig()): CommandOptions {
  const stored = cfg.claude.options;
  const result = { ...DEFAULT_OPTIONS } as Record<string, unknown>;
  for (const [key, schema] of Object.entries(commandOptions.shape)) {
    if (!(key in stored)) continue;
    const parsed = schema.safeParse(stored[key]);
    if (parsed.success) result[key] = parsed.data;
  }
  return result as CommandOptions;
}

/** Stored Antigravity CLI (`agy`) command options; a missing or invalid field falls back to its default. */
export function agyCommandOptionsOf(cfg: MfmConfig = loadConfig()): AgyCommandOptions {
  const stored = cfg.agy.options;
  const result = { ...DEFAULT_AGY_OPTIONS } as Record<string, unknown>;
  for (const [key, schema] of Object.entries(agyCommandOptions.shape)) {
    if (!(key in stored)) continue;
    const parsed = schema.safeParse(stored[key]);
    if (parsed.success) result[key] = parsed.data;
  }
  return result as AgyCommandOptions;
}

export function dataDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ ROOT, loadConfig().dataDir);
}

export function mapDir(mapId: string): string {
  return path.join(dataDir(), "maps", mapId);
}

export { PROMPT_NAMES, type PromptName };

export function promptFile(name: PromptName): string {
  return path.join(CONFIG_DIR, "prompts", `${name}.md`);
}

const frontmatterSchema = z
  .object({
    /** default values for template variables (overridden by caller vars) */
    vars: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();


/** Replace {{var}} placeholders in a single pass (substituted values are not re-scanned). */
export function renderTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([A-Za-z_][\w]*)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    if (v === undefined || v === null) return "";
    return typeof v === "string" ? v : String(v);
  });
}

/** Parse a prompt file; throws on malformed front matter. */
export function parsePrompt(source: string) {
  // gray-matter caches by input string; pass a fresh options object to bypass the cache.
  const parsed = matter(source, {});
  const fm = frontmatterSchema.parse(parsed.data ?? {});
  return { fm, content: parsed.content };
}

/** Render a prompt file with its front-matter `vars` as defaults. */
export function loadPrompt(name: PromptName, vars: Record<string, unknown> = {}): string {
  const { fm, content } = parsePrompt(fs.readFileSync(promptFile(name), "utf8"));
  const defaults: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm.vars ?? {})) {
    defaults[k] = typeof v === "string" ? v.trimEnd() : v;
  }
  return renderTemplate(content.trim(), { ...defaults, ...vars });
}
