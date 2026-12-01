import { z } from "zod";

/* ---------- Domain enums ---------- */

export const MAP_MODES = ["progressive", "full"] as const;
export type MapMode = (typeof MAP_MODES)[number];

export const MAP_STATUSES = ["generating", "ready", "error"] as const;
export type MapStatus = (typeof MAP_STATUSES)[number];

/** hidden: not yet drawn · revealed: on canvas · learned: user finished it */
export const NODE_STATES = ["hidden", "revealed", "learned"] as const;
export type NodeState = (typeof NODE_STATES)[number];

/** tree: parent→child · relation: cross-link between concepts */
export const EDGE_KINDS = ["tree", "relation"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/** explanation: markdown · interactive: HTML widget · animation: HTML + Three.js */
export const CONTENT_KINDS = ["explanation", "interactive", "animation"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const JOB_KINDS = ["outline", "explain", "expand", "visualize"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATUSES = ["running", "done", "error"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/* ---------- DTOs returned by the API ---------- */

export interface MapSummary {
  id: string;
  title: string;
  topic: string;
  mode: MapMode;
  status: MapStatus;
  nodeCount: number;
  learnedCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface MapDetail extends MapSummary {
  goal: string;
  materials: MaterialDTO[];
  nodes: NodeDTO[];
  edges: EdgeDTO[];
  /** jobs with status "running" for this map */
  activeJobs: JobDTO[];
}

export interface MaterialDTO {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface NodeDTO {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  /** global learning order, 0 = root; unique per map */
  order: number;
  depth: number;
  state: NodeState;
  /** 0..3, Claude's estimate; >=2 suggests a visualization helps */
  complexity: number;
  /** number of contents already generated for this node */
  contentCount: number;
}

export interface EdgeDTO {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string | null;
}

export interface ContentDTO {
  id: string;
  nodeId: string;
  kind: ContentKind;
  title: string;
  /** markdown for explanation, full HTML document for interactive/animation */
  body: string;
  createdAt: number;
}

export interface JobDTO {
  id: string;
  mapId: string;
  nodeId: string | null;
  kind: JobKind;
  status: JobStatus;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

/** Server-sent events on GET /api/jobs/:id/events (each `data:` line is one JSON JobEvent) */
export type JobEvent =
  | { type: "status"; job: JobDTO }
  /** human-readable activity line derived from Claude's stream (tool use, thinking) */
  | { type: "activity"; text: string }
  /** partial assistant text, when available */
  | { type: "delta"; text: string }
  | { type: "done"; job: JobDTO }
  | { type: "error"; job: JobDTO; message: string };

/* ---------- API request bodies ---------- */

/** POST /api/maps is multipart/form-data: topic, goal?, mode, files[]? */
export const createMapFields = z.object({
  topic: z.string().trim().min(1),
  goal: z.string().trim().default(""),
  mode: z.enum(MAP_MODES).default("progressive"),
});

export const patchMapBody = z.object({
  title: z.string().trim().min(1).optional(),
  mode: z.enum(MAP_MODES).optional(),
});

export const patchNodeBody = z.object({
  state: z.enum(NODE_STATES),
});

export const revealBody = z.object({
  /** next: reveal the next hidden node in learning order · all: reveal everything */
  scope: z.enum(["next", "all"]),
});

export const visualizeBody = z.object({
  kind: z.enum(["interactive", "animation"]),
  /** optional user hint, e.g. "show it as a rotating 3D model" */
  hint: z.string().trim().max(2000).optional(),
});

export const explainBody = z.object({
  /** follow-up question; empty = default deep explanation */
  question: z.string().trim().max(4000).optional(),
});

/* ---------- Settings (config/mfm.config.json and config/prompts) ---------- */

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const MODEL_ALIASES = ["sonnet", "opus", "haiku", "fable"] as const;

/** Built-in Claude Code tools MFM may hand to the model. Anything else stays unavailable. */
export const PERMISSIONS = {
  readMaterials: ["Read", "Glob", "Grep"],
  webSearch: ["WebSearch"],
  webFetch: ["WebFetch"],
} as const;
export type PermissionKey = keyof typeof PERMISSIONS;

export const permissionsSchema = z.object({
  readMaterials: z.boolean(),
  webSearch: z.boolean(),
  webFetch: z.boolean(),
});

/** The part of the config the UI edits; everything else in the file is preserved. */
export const settingsBody = z.object({
  claude: z.object({
    bin: z.string().trim().min(1).max(1000),
    model: z.string().trim().min(1).max(200),
    effort: z.enum(EFFORTS),
    timeoutSec: z.number().int().min(30).max(7200),
  }),
  permissions: permissionsSchema,
});
export type SettingsBody = z.infer<typeof settingsBody>;

export interface SettingsDTO extends SettingsBody {
  /** MFM_CLAUDE_MODEL, which overrides the configured model when set */
  envModel: string | null;
}

export const PROMPT_NAMES = ["system", "outline", "expand", "explain", "visualize"] as const;
export type PromptName = (typeof PROMPT_NAMES)[number];

export interface PromptDTO {
  name: PromptName;
  /** the whole file, front matter included */
  source: string;
  /** differs from the shipped default */
  modified: boolean;
}

export const promptBody = z.object({
  source: z.string().min(1).max(200_000),
});

/* ---------- Claude structured outputs (validated with zod, sent via --json-schema) ---------- */

/** Node keys are Claude-local identifiers (e.g. "n1"); the server maps them to DB ids. */
export const outlineOutput = z.object({
  title: z.string().min(1),
  nodes: z
    .array(
      z.object({
        key: z.string().min(1),
        parentKey: z.string().nullable(),
        title: z.string().min(1),
        summary: z.string(),
        order: z.number().int().min(0),
        complexity: z.number().int().min(0).max(3),
      }),
    )
    .min(1),
  relations: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      label: z.string(),
    }),
  ),
});
export type OutlineOutput = z.infer<typeof outlineOutput>;

export const expandOutput = z.object({
  children: z
    .array(
      z.object({
        key: z.string().min(1),
        parentKey: z.string().nullable(),
        title: z.string().min(1),
        summary: z.string(),
        complexity: z.number().int().min(0).max(3),
      }),
    )
    .min(1),
  relations: z.array(z.object({ from: z.string(), to: z.string(), label: z.string() })),
});
export type ExpandOutput = z.infer<typeof expandOutput>;

export const explainOutput = z.object({
  title: z.string().min(1),
  markdown: z.string().min(1),
});
export type ExplainOutput = z.infer<typeof explainOutput>;

export const visualizeOutput = z.object({
  title: z.string().min(1),
  /** a complete standalone HTML document */
  html: z.string().min(1),
});
export type VisualizeOutput = z.infer<typeof visualizeOutput>;
