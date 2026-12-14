import { z } from "zod";
import {
  AGENT_KINDS,
  agyCommandOptions,
  commandOptions,
  type AgentKind,
  type AgyCommandOptions,
  type CommandOptions,
} from "@/lib/command";

/* ---------- Domain enums ---------- */

export const MAP_MODES = ["progressive", "full"] as const;
export type MapMode = (typeof MAP_MODES)[number];

export const MAP_STATUSES = ["generating", "ready", "error"] as const;
export type MapStatus = (typeof MAP_STATUSES)[number];

/** hidden: not yet drawn · revealed: on canvas. How far a node has been learned is its stars, not its state. */
export const NODE_STATES = ["hidden", "revealed"] as const;
export type NodeState = (typeof NODE_STATES)[number];

/**
 * A node's lesson is split into 1..MAX_LEVELS levels, each a separate text that goes deeper
 * (1 the picture · 2 how it works · 3 the exact version). Finishing a level earns one star.
 */
export const MAX_LEVELS = 3;

/** explanation: markdown · interactive: HTML widget · animation: HTML + Three.js · quiz: JSON (QuizOutput) */
export const CONTENT_KINDS = ["explanation", "interactive", "animation", "quiz"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const JOB_KINDS = ["outline", "explain", "expand", "visualize", "quiz"] as const;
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
  /** nodes to learn — the root is the map's title and is not counted */
  nodeCount: number;
  /** stars earned across the map, out of `starTotal` (one per level of every node) */
  stars: number;
  starTotal: number;
  createdAt: number;
  updatedAt: number;
}

export interface MapDetail extends MapSummary {
  goal: string;
  materials: MaterialDTO[];
  nodes: NodeDTO[];
  /** jobs with status "running" for this map */
  activeJobs: JobDTO[];
}

export interface MaterialDTO {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/**
 * A map is a dependency tree: `parentId` is what the node builds on, and everything a node builds on is
 * one of its ancestors. The root (parentId null) is the topic's title, not something to learn.
 */
export interface NodeDTO {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  /** global learning order, 0 = root; unique per map */
  order: number;
  depth: number;
  state: NodeState;
  /** levels of this node's lesson, 1..MAX_LEVELS (Claude's call); 0 for the root, which is not learned */
  levels: number;
  /** levels finished, 0..levels. All of them = gold. */
  stars: number;
  /** the quiz that follows the last level has been passed: gold becomes rainbow */
  quizPassed: boolean;
  /** number of contents already generated for this node */
  contentCount: number;
}

export interface ContentDTO {
  id: string;
  nodeId: string;
  kind: ContentKind;
  /** for an explanation: the lesson level it is (1..levels); null for an answer to a question, or the root's overview */
  level: number | null;
  title: string;
  /** markdown for explanation, full HTML document for interactive/animation, JSON (QuizOutput) for quiz */
  body: string;
  createdAt: number;
}

export interface JobDTO {
  id: string;
  mapId: string;
  nodeId: string | null;
  kind: JobKind;
  /** for an explain job: the lesson level being written; null for an answer, an overview and every other kind */
  level: number | null;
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
  /** assistant text outside the structured output, when there is any */
  | { type: "delta"; text: string }
  /**
   * The content being written, as it is written: `text` is appended to the draft so far; with `reset`
   * it replaces it (a late subscriber gets the whole draft so far this way, and a retry starts over).
   */
  | { type: "draft"; text: string; reset?: boolean }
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

/** Exactly one of the two: set the stars (one more, or fewer), or record that the quiz was passed. */
export const patchNodeBody = z
  .object({
    stars: z.number().int().min(0).max(MAX_LEVELS).optional(),
    quizPassed: z.literal(true).optional(),
  })
  .refine((b) => (b.stars === undefined) !== (b.quizPassed === undefined), "send either stars or quizPassed");
export type PatchNodeBody = z.infer<typeof patchNodeBody>;

export const revealBody = z.object({
  /** next: reveal the next hidden node in learning order · all: reveal everything */
  scope: z.enum(["next", "all"]),
});

export const visualizeBody = z.object({
  kind: z.enum(["interactive", "animation"]),
  /** optional user hint, e.g. "show it as a rotating 3D model" */
  hint: z.string().trim().max(2000).optional(),
});

/** A level of the node's lesson, or an answer to a question about it. Neither: the root's overview. */
export const explainBody = z
  .object({
    level: z.number().int().min(1).max(MAX_LEVELS).optional(),
    question: z.string().trim().max(4000).optional(),
  })
  .refine((b) => !(b.level !== undefined && b.question), "send either level or question");
export type ExplainBody = z.infer<typeof explainBody>;

/* ---------- Settings (config/mfm.config.json and config/prompts) ---------- */

export const settingsBody = z.object({
  agent: z.enum(AGENT_KINDS),
  claude: commandOptions,
  agy: agyCommandOptions,
});
export type SettingsBody = z.infer<typeof settingsBody>;

export interface SettingsDTO extends SettingsBody {
  /** executables MFM starts per agent (config file only) */
  bins: Record<AgentKind, string>;
  defaults: {
    claude: CommandOptions;
    agy: AgyCommandOptions;
  };
}

export const PROMPT_NAMES = [
  "system",
  "outline",
  "audit",
  "expand",
  "explain",
  "answer",
  "overview",
  "quiz",
  "visualize",
] as const;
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

/**
 * Node keys are Claude-local identifiers (e.g. "n1"); the server maps them to DB ids.
 * Nodes are listed in learning order; the list position is the order.
 */
export const outlineOutput = z.object({
  title: z.string().min(1),
  nodes: z
    .array(
      z.object({
        key: z.string().min(1),
        parentKey: z.string().nullable(),
        /** keys of every node this one builds on; the server makes each of them an ancestor */
        requires: z.array(z.string()).default([]),
        title: z.string().min(1),
        summary: z.string(),
        /** levels of the node's lesson (the root's is ignored) */
        levels: z.number().int().min(1).max(MAX_LEVELS),
      }),
    )
    .min(1),
});
export type OutlineOutput = z.infer<typeof outlineOutput>;

/** Second look at the arranged tree: what a node builds on that is not on its path to the root. */
export const auditOutput = z.object({
  missing: z.array(
    z.object({
      key: z.string(),
      requires: z.array(z.string()),
    }),
  ),
});
export type AuditOutput = z.infer<typeof auditOutput>;

export const expandOutput = z.object({
  children: z
    .array(
      z.object({
        key: z.string().min(1),
        parentKey: z.string().nullable(),
        requires: z.array(z.string()).default([]),
        title: z.string().min(1),
        summary: z.string(),
        /** levels of the node's lesson (the root's is ignored) */
        levels: z.number().int().min(1).max(MAX_LEVELS),
      }),
    )
    .min(1),
});
export type ExpandOutput = z.infer<typeof expandOutput>;

/** One level of a lesson, or the root's overview. */
export const lessonOutput = z.object({
  markdown: z.string().min(1),
});
export type LessonOutput = z.infer<typeof lessonOutput>;

/** An answer to a question about a node; `title` is its tab label. */
export const answerOutput = z.object({
  title: z.string().min(1),
  markdown: z.string().min(1),
});
export type AnswerOutput = z.infer<typeof answerOutput>;

/**
 * The quiz that follows a node's last level: flash cards with options, checked by the app. A card
 * whose `answer` is not an index into its `options` is dropped by the server.
 */
export const quizOutput = z.object({
  cards: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).min(2).max(4),
        /** index of the right option */
        answer: z.number().int().min(0),
        /** shown on the back: why the right option is right */
        explanation: z.string().min(1),
      }),
    )
    .min(1),
});
export type QuizOutput = z.infer<typeof quizOutput>;
export type QuizCard = QuizOutput["cards"][number];

export const visualizeOutput = z.object({
  title: z.string().min(1),
  /** a complete standalone HTML document */
  html: z.string().min(1),
});
export type VisualizeOutput = z.infer<typeof visualizeOutput>;
