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
    parentId: text("parent_id"),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    order: integer("order").notNull(),
    depth: integer("depth").notNull(),
    state: text("state", { enum: ["hidden", "revealed", "learned"] }).notNull(),
    complexity: integer("complexity").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("nodes_map").on(t.mapId)],
);

export const edges = sqliteTable(
  "edges",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    target: text("target").notNull(),
    kind: text("kind", { enum: ["tree", "relation"] }).notNull(),
    label: text("label"),
  },
  (t) => [index("edges_map").on(t.mapId)],
);

export const contents = sqliteTable(
  "contents",
  {
    id: text("id").primaryKey(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    kind: text("kind", { enum: ["explanation", "interactive", "animation"] }).notNull(),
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
    kind: text("kind", { enum: ["outline", "explain", "expand", "visualize"] }).notNull(),
    status: text("status", { enum: ["running", "done", "error"] }).notNull(),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    finishedAt: integer("finished_at"),
  },
  (t) => [index("jobs_map").on(t.mapId)],
);
