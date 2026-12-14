import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const maps = sqliteTable("maps", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  topic: text("topic").notNull(),
  goal: text("goal").notNull().default(""),
  mode: text("mode", { enum: ["progressive", "full"] }).notNull(),
  status: text("status", { enum: ["generating", "ready", "error"] }).notNull(),
  /** Claude Code session that holds the map's base context (outline + materials) */
  claudeSessionId: text("claude_session_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const materials = sqliteTable(
  "materials",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** path relative to the map's working directory */
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("materials_map").on(t.mapId)],
);

export const nodes = sqliteTable(
  "nodes",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    /** the node this one builds on (its direct prerequisite); null for the root, which is the map's title */
    parentId: text("parent_id"),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    order: integer("order").notNull(),
    depth: integer("depth").notNull(),
    state: text("state", { enum: ["hidden", "revealed"] }).notNull(),
    /** levels of the node's lesson: 1..3, 0 for the root */
    levels: integer("levels").notNull().default(1),
    /** levels finished */
    stars: integer("stars").notNull().default(0),
    quizPassed: integer("quiz_passed", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("nodes_map").on(t.mapId)],
);

export const contents = sqliteTable(
  "contents",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    kind: text("kind", { enum: ["explanation", "interactive", "animation", "quiz"] }).notNull(),
    /** lesson level of an explanation; null for answers, the root's overview and everything else */
    level: integer("level"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("contents_node").on(t.nodeId)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    nodeId: text("node_id"),
    kind: text("kind", { enum: ["outline", "explain", "expand", "visualize", "quiz"] }).notNull(),
    /** for an explain job: the lesson level being written; null otherwise */
    level: integer("level"),
    status: text("status", { enum: ["running", "done", "error"] }).notNull(),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    finishedAt: integer("finished_at"),
  },
  (t) => [index("jobs_map").on(t.mapId)],
);
