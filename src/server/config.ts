import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import { EFFORTS, PROMPT_NAMES, type PromptName } from "@/lib/contracts";

const ROOT = process.cwd();
export const CONFIG_DIR = path.join(ROOT, "config");
export const CONFIG_FILE = path.join(CONFIG_DIR, "mfm.config.json");
/** Shipped copies of the prompts, used to reset edited ones. */
export const DEFAULT_PROMPTS_DIR = path.join(CONFIG_DIR, "defaults", "prompts");

const configSchema = z.object({
  claude: z
    .object({
      bin: z.string().default("claude"),
      model: z.string().default("sonnet"),
      effort: z.string().default("medium"),
      timeoutSec: z.number().positive().default(900),
      extraArgs: z.array(z.string()).default([]),
    })
    .prefault({}),
  /** Which tool groups the model may use (see PERMISSIONS in contracts). */
  permissions: z
    .object({
      readMaterials: z.boolean().default(true),
      webSearch: z.boolean().default(false),
      webFetch: z.boolean().default(false),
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
  const cfg = configSchema.parse(raw);
  // Test/ops hook: override the model for every call without touching the config file.
  if (process.env.MFM_CLAUDE_MODEL) cfg.claude.model = process.env.MFM_CLAUDE_MODEL;
  return cfg;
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
    model: z.string().trim().min(1).optional(),
    effort: z.enum(EFFORTS).optional(),
    tools: z.array(z.string().trim().min(1)).optional(),
    timeoutSec: z.number().int().min(30).max(7200).optional(),
    /** default values for template variables (overridden by caller vars) */
    vars: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();

export interface LoadedPrompt {
  text: string;
  model?: string;
  effort?: string;
  tools?: string[];
  timeoutSec?: number;
}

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

export function loadPrompt(name: PromptName, vars: Record<string, unknown> = {}): LoadedPrompt {
  const { fm, content } = parsePrompt(fs.readFileSync(promptFile(name), "utf8"));
  const defaults: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm.vars ?? {})) {
    defaults[k] = typeof v === "string" ? v.trimEnd() : v;
  }
  return {
    text: renderTemplate(content.trim(), { ...defaults, ...vars }),
    model: fm.model,
    effort: fm.effort,
    tools: fm.tools,
    timeoutSec: fm.timeoutSec,
  };
}
