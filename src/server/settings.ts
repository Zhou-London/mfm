import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { EFFORTS, type PromptDTO, type PromptName, type SettingsBody, type SettingsDTO } from "@/lib/contracts";
import { CONFIG_FILE, DEFAULT_PROMPTS_DIR, loadConfig, parsePrompt, promptFile } from "./config";
import { HttpError } from "./maps";

/** Write via a temp file so a crash never leaves a half-written config behind. */
function writeAtomic(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

export function getSettings(): SettingsDTO {
  const cfg = loadConfig();
  const { bin, effort, timeoutSec } = cfg.claude;
  // loadConfig applies MFM_CLAUDE_MODEL; show the configured value and report the override separately.
  const envModel = process.env.MFM_CLAUDE_MODEL || null;
  const model = envModel ? configuredModel() : cfg.claude.model;
  // Hand-edited values outside the form's range are shown (and saved back) clamped, so saves never fail on them.
  return {
    claude: {
      bin,
      model,
      effort: (EFFORTS as readonly string[]).includes(effort) ? (effort as SettingsDTO["claude"]["effort"]) : "medium",
      timeoutSec: Math.min(7200, Math.max(30, Math.round(timeoutSec))),
    },
    permissions: cfg.permissions,
    envModel,
  };
}

function readRaw(): Record<string, unknown> {
  if (!fs.existsSync(CONFIG_FILE)) return {};
  const raw: unknown = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function configuredModel(): string {
  const claude = readRaw().claude as { model?: unknown } | undefined;
  return typeof claude?.model === "string" ? claude.model : "sonnet";
}

/** Merge the editable fields into the config file, keeping everything else (dataDir, extraArgs, …). */
export function saveSettings(body: SettingsBody): SettingsDTO {
  const raw = readRaw();
  const claude = (raw.claude && typeof raw.claude === "object" ? raw.claude : {}) as Record<string, unknown>;
  const permissions = (raw.permissions && typeof raw.permissions === "object" ? raw.permissions : {}) as Record<
    string,
    unknown
  >;
  const next = {
    ...raw,
    claude: { ...claude, ...body.claude },
    permissions: { ...permissions, ...body.permissions },
  };
  writeAtomic(CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`);
  return getSettings();
}

function defaultPrompt(name: PromptName): string | null {
  const file = path.join(DEFAULT_PROMPTS_DIR, `${name}.md`);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

/** Line endings differ between git checkouts and the browser; compare without them. */
const normalizeEol = (s: string) => s.replace(/\r\n/g, "\n");
const normalize = (s: string) => normalizeEol(s).trimEnd();

function promptDTO(name: PromptName, source: string): PromptDTO {
  const def = defaultPrompt(name);
  return { name, source, modified: def !== null && normalize(def) !== normalize(source) };
}

export function getPrompt(name: PromptName): PromptDTO {
  return promptDTO(name, normalizeEol(fs.readFileSync(promptFile(name), "utf8")));
}

export function savePrompt(name: PromptName, source: string): PromptDTO {
  try {
    parsePrompt(source);
  } catch (err) {
    const detail = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : err instanceof Error ? err.message : String(err);
    throw new HttpError(400, `front matter: ${detail}`);
  }
  const text = source.replace(/\r\n/g, "\n");
  writeAtomic(promptFile(name), text.endsWith("\n") ? text : `${text}\n`);
  return getPrompt(name);
}

export function resetPrompt(name: PromptName): PromptDTO {
  const def = defaultPrompt(name);
  if (def === null) throw new HttpError(404, "no default for this prompt");
  writeAtomic(promptFile(name), def);
  return getPrompt(name);
}
