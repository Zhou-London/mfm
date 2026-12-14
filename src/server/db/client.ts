import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";
import { dataDir } from "../config";

const DDL = `
CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  claude_session_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS materials_map ON materials(map_id);
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
  parent_id TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  "order" INTEGER NOT NULL,
  depth INTEGER NOT NULL,
  state TEXT NOT NULL,
  levels INTEGER NOT NULL DEFAULT 1,
  stars INTEGER NOT NULL DEFAULT 0,
  quiz_passed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS nodes_map ON nodes(map_id);
CREATE TABLE IF NOT EXISTS contents (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  level INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contents_node ON contents(node_id);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
  node_id TEXT,
  kind TEXT NOT NULL,
  level INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_map ON jobs(map_id);
`;

/**
 * Bring a database written by an earlier version up to the tables above. Each step looks at the
 * columns that are there, so it runs once and is safe to run again.
 */
function migrate(sqlite: DatabaseSync) {
  const columns = (table: string) =>
    new Set((sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));

  // Nodes used to be "learned" or not, with a complexity estimate. They now have a lesson of 1–3 levels
  // and a star per finished level; the root, which is only the map's title, has none.
  const node = columns("nodes");
  if (!node.has("levels")) {
    sqlite.exec("BEGIN");
    try {
      sqlite.exec(`
        ALTER TABLE nodes ADD COLUMN levels INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE nodes ADD COLUMN stars INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE nodes ADD COLUMN quiz_passed INTEGER NOT NULL DEFAULT 0;
      `);
      if (node.has("complexity")) {
        sqlite.exec("UPDATE nodes SET levels = CASE WHEN complexity >= 3 THEN 3 WHEN complexity = 2 THEN 2 ELSE 1 END");
      }
      sqlite.exec(`
        UPDATE nodes SET levels = 0 WHERE parent_id IS NULL;
        UPDATE nodes SET stars = levels, state = 'revealed' WHERE state = 'learned';
      `);
      sqlite.exec("COMMIT");
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  }
  if (columns("nodes").has("complexity")) sqlite.exec("ALTER TABLE nodes DROP COLUMN complexity");

  // Explanations written before lessons had levels stay as they are: extra reading with no level.
  if (!columns("contents").has("level")) sqlite.exec("ALTER TABLE contents ADD COLUMN level INTEGER");
  if (!columns("jobs").has("level")) sqlite.exec("ALTER TABLE jobs ADD COLUMN level INTEGER");
}

type Method = "run" | "all" | "values" | "get";
export type Db = SqliteRemoteDatabase<typeof schema>;

interface DbHandle {
  sqlite: DatabaseSync;
  db: Db;
}

const g = globalThis as unknown as { __mfmDb?: DbHandle };

function exec(sqlite: DatabaseSync, sql: string, params: unknown[], method: Method): { rows: unknown[] } {
  const stmt = sqlite.prepare(sql);
  const args = params as SQLInputValue[];
  if (method === "run") {
    stmt.run(...args);
    return { rows: [] };
  }
  stmt.setReturnArrays(true);
  if (method === "get") {
    // drizzle's proxy expects the single row array itself in `rows` for get
    return { rows: stmt.get(...args) as unknown as unknown[] };
  }
  return { rows: stmt.all(...args) as unknown[] };
}

function init(): DbHandle {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const sqlite = new DatabaseSync(path.join(dir, "mfm.db"));
  sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  sqlite.exec(DDL);
  migrate(sqlite);
  // Maps used to carry cross links; a map is now a plain dependency tree (nodes.parent_id).
  sqlite.exec("DROP TABLE IF EXISTS edges");

  // Anything left "running" belongs to a previous server process.
  const now = Date.now();
  sqlite
    .prepare("UPDATE jobs SET status='error', error='interrupted', finished_at=? WHERE status='running'")
    .run(now);
  sqlite
    .prepare("UPDATE maps SET status='error', updated_at=? WHERE status='generating'")
    .run(now);

  const db = drizzle(
    async (sql, params, method) => exec(sqlite, sql, params, method),
    // batch: executed synchronously inside one transaction → atomic
    async (queries) => {
      sqlite.exec("BEGIN");
      try {
        const out = queries.map((q) => {
          const r = exec(sqlite, q.sql, q.params, q.method);
          return q.method === "get" ? { rows: r.rows === undefined ? [] : [r.rows] } : r;
        });
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    { schema },
  );
  return { sqlite, db };
}

function handle(): DbHandle {
  if (!g.__mfmDb) g.__mfmDb = init();
  return g.__mfmDb;
}

/** Drizzle database (lazy singleton, survives dev HMR). */
export function getDb(): Db {
  return handle().db;
}

/** Raw node:sqlite handle for the rare case drizzle is awkward. */
export function getSqlite(): DatabaseSync {
  return handle().sqlite;
}
