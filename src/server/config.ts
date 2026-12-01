import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";

const ROOT = process.cwd();
const CONFIG_DIR = path.join(ROOT, "config");

const configSchema = z.object({
  claude: z
    .object({
      bin: z.string().default("claude"),
      model: z.string().default("sonnet"),
      effort: z.string().default("medium"),
      timeoutSec: z.number().positive().default(600),
      extraArgs: z.array(z.string()).default([]),
    })
    .prefault({}),
  dataDir: z.string().default("data"),
});
export type MfmConfig = z.infer<typeof configSchema>;

/** Re-read on every call so edits apply without restarting. */
export function loadConfig(): MfmConfig {
  const file = path.join(CONFIG_DIR, "mfm.config.json");
  let raw: unknown = {};
  if (fs.existsSync(file)) {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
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

export type PromptName = "system" | "outline" | "expand" | "explain" | "visualize";

const frontmatterSchema = z
  .object({
    model: z.string().optional(),
    effort: z.string().optional(),
    tools: z.array(z.string()).optional(),
    timeoutSec: z.number().positive().optional(),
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

export function loadPrompt(name: PromptName, vars: Record<string, unknown> = {}): LoadedPrompt {
  const file = path.join(CONFIG_DIR, "prompts", `${name}.md`);
  const source = fs.readFileSync(file, "utf8");
  // gray-matter caches by input string; pass a fresh options object to bypass the cache.
  const parsed = matter(source, {});
  const fm = frontmatterSchema.parse(parsed.data ?? {});
  const defaults: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm.vars ?? {})) {
    defaults[k] = typeof v === "string" ? v.trimEnd() : v;
  }
  return {
    text: renderTemplate(parsed.content.trim(), { ...defaults, ...vars }),
    model: fm.model,
    effort: fm.effort,
    tools: fm.tools,
    timeoutSec: fm.timeoutSec,
  };
}
