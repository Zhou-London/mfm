import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { buildAgyUserArgs, buildUserArgs, DEFAULT_AGY_OPTIONS, DEFAULT_OPTIONS } from "@/lib/command";
import {
  type PromptDTO,
  type PromptName,
  type SettingsBody,
  type SettingsDTO,
} from "@/lib/contracts";
import {
  agyCommandOptionsOf,
  commandOptionsOf,
  CONFIG_FILE,
  DEFAULT_PROMPTS_DIR,
  loadConfig,
  parsePrompt,
  promptFile,
} from "./config";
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
  return {
    agent: cfg.agent,
    claude: commandOptionsOf(cfg),
    agy: agyCommandOptionsOf(cfg),
    bins: {
      claude: cfg.claude.bin,
      agy: cfg.agy.bin,
    },
    defaults: {
      claude: DEFAULT_OPTIONS,
      agy: DEFAULT_AGY_OPTIONS,
    },
  };
}

function readRaw(): Record<string, unknown> {
  if (!fs.existsSync(CONFIG_FILE)) return {};
  const raw: unknown = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

/** Store the selected agent and both sets of command options (checked the way the runners build them), keeping the rest of the file. */
export function saveSettings(body: SettingsBody): SettingsDTO {
  try {
    buildUserArgs(body.claude);
    buildAgyUserArgs(body.agy);
  } catch (err) {
    throw new HttpError(400, (err as Error).message);
  }
  const raw = readRaw();
  const claude = (raw.claude && typeof raw.claude === "object" ? raw.claude : {}) as Record<string, unknown>;
  const agy = (raw.agy && typeof raw.agy === "object" ? raw.agy : {}) as Record<string, unknown>;
  delete claude.args;
  delete agy.args;
  const next = {
    ...raw,
    agent: body.agent,
    claude: { ...claude, options: body.claude },
    agy: { ...agy, options: body.agy },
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
    const detail =
      err instanceof ZodError
        ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        : err instanceof Error
          ? err.message
          : String(err);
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
