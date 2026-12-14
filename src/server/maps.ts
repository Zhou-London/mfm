import fs from "node:fs";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type {
  ContentDTO,
  MapDetail,
  MapSummary,
  MaterialDTO,
  NodeDTO,
  PatchNodeBody,
} from "@/lib/contracts";
import { canEarn } from "@/lib/graph";
import { mapDir } from "./config";
import { closeWarmAgyForDir } from "./agy/runner";
import { getDb } from "./db/client";
import { contents, maps, materials, nodes } from "./db/schema";
import { abortJobsForMap, runningJobsForMap } from "./jobs";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type MapRow = typeof maps.$inferSelect;
type NodeRow = typeof nodes.$inferSelect;

export async function getMapRow(mapId: string): Promise<MapRow> {
  const row = await getDb().select().from(maps).where(eq(maps.id, mapId)).get();
  if (!row) throw new HttpError(404, "map not found");
  return row;
}

export async function getNodeRow(mapId: string, nodeId: string): Promise<NodeRow> {
  const row = await getDb()
    .select()
    .from(nodes)
    .where(and(eq(nodes.id, nodeId), eq(nodes.mapId, mapId)))
    .get();
  if (!row) throw new HttpError(404, "node not found");
  return row;
}

export async function touchMap(mapId: string) {
  await getDb().update(maps).set({ updatedAt: Date.now() }).where(eq(maps.id, mapId));
}

interface Counts {
  /** nodes to learn — the root is the map's title, so it is not counted */
  total: number;
  stars: number;
  starTotal: number;
}

function countsOf(rows: Pick<NodeRow, "parentId" | "levels" | "stars">[]): Counts {
  const learnable = rows.filter((n) => n.parentId !== null);
  return {
    total: learnable.length,
    stars: learnable.reduce((sum, n) => sum + Math.min(n.stars, n.levels), 0),
    starTotal: learnable.reduce((sum, n) => sum + n.levels, 0),
  };
}

async function nodeCounts(): Promise<Map<string, Counts>> {
  const rows = await getDb()
    .select({
      mapId: nodes.mapId,
      total: sql<number>`count(*)`,
      stars: sql<number>`sum(min(${nodes.stars}, ${nodes.levels}))`,
      starTotal: sql<number>`sum(${nodes.levels})`,
    })
    .from(nodes)
    .where(isNotNull(nodes.parentId))
    .groupBy(nodes.mapId)
    .all();
  return new Map(
    rows.map((r) => [
      r.mapId,
      { total: Number(r.total), stars: Number(r.stars ?? 0), starTotal: Number(r.starTotal ?? 0) },
    ]),
  );
}

function toSummary(m: MapRow, c?: Counts): MapSummary {
  return {
    id: m.id,
    title: m.title,
    topic: m.topic,
    mode: m.mode,
    status: m.status,
    nodeCount: c?.total ?? 0,
    stars: c?.stars ?? 0,
    starTotal: c?.starTotal ?? 0,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export async function listMaps(): Promise<MapSummary[]> {
  const [rows, counts] = await Promise.all([
    getDb().select().from(maps).orderBy(desc(maps.updatedAt)).all(),
    nodeCounts(),
  ]);
  return rows.map((m) => toSummary(m, counts.get(m.id)));
}

export function toNodeDTO(n: NodeRow, contentCount = 0): NodeDTO {
  return {
    id: n.id,
    parentId: n.parentId,
    title: n.title,
    summary: n.summary,
    order: n.order,
    depth: n.depth,
    state: n.state,
    levels: n.levels,
    stars: Math.min(n.stars, n.levels),
    quizPassed: n.quizPassed,
    contentCount,
  };
}

export function toContentDTO(c: typeof contents.$inferSelect): ContentDTO {
  return {
    id: c.id,
    nodeId: c.nodeId,
    kind: c.kind,
    level: c.level,
    title: c.title,
    body: c.body,
    createdAt: c.createdAt,
  };
}

async function contentCounts(mapId: string): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ nodeId: contents.nodeId, n: sql<number>`count(*)` })
    .from(contents)
    .where(eq(contents.mapId, mapId))
    .groupBy(contents.nodeId)
    .all();
  return new Map(rows.map((r) => [r.nodeId, Number(r.n)]));
}

export async function getNodeDTO(mapId: string, nodeId: string): Promise<NodeDTO> {
  const n = await getNodeRow(mapId, nodeId);
  const row = await getDb()
    .select({ n: sql<number>`count(*)` })
    .from(contents)
    .where(eq(contents.nodeId, nodeId))
    .get();
  return toNodeDTO(n, Number(row?.n ?? 0));
}

export async function getMapDetail(mapId: string): Promise<MapDetail> {
  const db = getDb();
  const m = await getMapRow(mapId);
  const [nodeRows, materialRows, counts, activeJobs] = await Promise.all([
    db.select().from(nodes).where(eq(nodes.mapId, mapId)).orderBy(asc(nodes.order)).all(),
    db.select().from(materials).where(eq(materials.mapId, mapId)).orderBy(asc(materials.createdAt)).all(),
    contentCounts(mapId),
    runningJobsForMap(mapId),
  ]);
  const nodeDTOs = nodeRows.map((n) => toNodeDTO(n, counts.get(n.id) ?? 0));
  const materialDTOs: MaterialDTO[] = materialRows.map((x) => ({ id: x.id, name: x.name, mime: x.mime, size: x.size }));
  return {
    ...toSummary(m, countsOf(nodeRows)),
    goal: m.goal,
    materials: materialDTOs,
    nodes: nodeDTOs,
    activeJobs,
  };
}

/* ---------- reveal logic ---------- */

/** Reveal the hidden node with the smallest order whose parent is visible (or that has no parent). */
export async function revealNext(mapId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db.select().from(nodes).where(eq(nodes.mapId, mapId)).orderBy(asc(nodes.order)).all();
  const visible = new Set(rows.filter((n) => n.state !== "hidden").map((n) => n.id));
  const ids = new Set(rows.map((n) => n.id));
  const next = rows.find(
    (n) => n.state === "hidden" && (n.parentId === null || !ids.has(n.parentId) || visible.has(n.parentId)),
  );
  if (!next) return [];
  await db.update(nodes).set({ state: "revealed" }).where(eq(nodes.id, next.id));
  await touchMap(mapId);
  return [next.id];
}

/** Reveal the hidden nodes that build directly on `nodeId`; ids returned in learning order. */
async function revealChildren(mapId: string, nodeId: string): Promise<string[]> {
  const db = getDb();
  const hidden = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(and(eq(nodes.mapId, mapId), eq(nodes.parentId, nodeId), eq(nodes.state, "hidden")))
    .orderBy(asc(nodes.order))
    .all();
  if (hidden.length === 0) return [];
  const ids = hidden.map((h) => h.id);
  await db.update(nodes).set({ state: "revealed" }).where(inArray(nodes.id, ids));
  await touchMap(mapId);
  return ids;
}

/** Reveal every hidden node; ids returned in learning order. */
export async function revealAll(mapId: string): Promise<string[]> {
  const db = getDb();
  const hidden = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(and(eq(nodes.mapId, mapId), eq(nodes.state, "hidden")))
    .orderBy(asc(nodes.order))
    .all();
  if (hidden.length === 0) return [];
  const ids = hidden.map((h) => h.id);
  await db.update(nodes).set({ state: "revealed" }).where(inArray(nodes.id, ids));
  await touchMap(mapId);
  return ids;
}

async function hasContent(nodeId: string, kind: "explanation" | "quiz", level?: number): Promise<boolean> {
  const row = await getDb()
    .select({ id: contents.id })
    .from(contents)
    .where(
      and(
        eq(contents.nodeId, nodeId),
        eq(contents.kind, kind),
        level === undefined ? undefined : eq(contents.level, level),
      ),
    )
    .get();
  return row !== undefined;
}

/**
 * Record progress on a node: its stars (one more, or any number fewer), or that its quiz was passed.
 * A star is earned for a level that has been written, in order, and only as far as the node it builds
 * on has got (see `canEarn`). The first star unlocks what builds on the node.
 */
export async function setNodeProgress(
  mapId: string,
  nodeId: string,
  patch: PatchNodeBody,
): Promise<{ node: NodeDTO; revealed: string[] }> {
  const m = await getMapRow(mapId);
  const row = await getNodeRow(mapId, nodeId);
  if (row.parentId === null) throw new HttpError(400, "the root is not a node to learn");
  const db = getDb();
  let revealed: string[] = [];

  if (patch.quizPassed) {
    if (row.stars < row.levels) throw new HttpError(409, "the quiz comes after the last level");
    if (!(await hasContent(nodeId, "quiz"))) throw new HttpError(409, "this node has no quiz yet");
    await db.update(nodes).set({ quizPassed: true }).where(eq(nodes.id, nodeId));
  } else if (patch.stars !== undefined && patch.stars !== row.stars) {
    const stars = patch.stars;
    if (stars > row.stars) {
      const parent = await db.select().from(nodes).where(eq(nodes.id, row.parentId)).get();
      if (!canEarn(row, stars, parent)) throw new HttpError(409, "this star cannot be earned yet");
      if (!(await hasContent(nodeId, "explanation", stars))) {
        throw new HttpError(409, "this level has not been written yet");
      }
      await db.update(nodes).set({ stars }).where(eq(nodes.id, nodeId));
      // The first star unlocks what builds on the node; at the end of a branch, move on along the learning order.
      if (row.stars === 0 && m.mode === "progressive") {
        revealed = await revealChildren(mapId, nodeId);
        if (revealed.length === 0) revealed = await revealNext(mapId);
      }
    } else {
      // Taking stars back also takes back the quiz, which belongs to the finished lesson.
      await db.update(nodes).set({ stars, quizPassed: false }).where(eq(nodes.id, nodeId));
    }
  }
  await touchMap(mapId);
  return { node: await getNodeDTO(mapId, nodeId), revealed };
}

export async function patchMap(mapId: string, patch: { title?: string; mode?: "progressive" | "full" }) {
  await getMapRow(mapId);
  const set: Partial<MapRow> = { updatedAt: Date.now() };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.mode !== undefined) set.mode = patch.mode;
  await getDb().update(maps).set(set).where(eq(maps.id, mapId));
  if (patch.mode === "full") await revealAll(mapId);
  return getMapDetail(mapId);
}

export async function deleteMap(mapId: string) {
  await getMapRow(mapId);
  await abortJobsForMap(mapId);
  await closeWarmAgyForDir(mapDir(mapId));
  await getDb().delete(maps).where(eq(maps.id, mapId)); // children via ON DELETE CASCADE
  await fs.promises
    .rm(mapDir(mapId), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    .catch((err) => console.error(`[mfm] could not remove map dir ${mapId}:`, err));
}

/** Wipe generated structure before re-running the outline. */
export async function clearMapStructure(mapId: string) {
  const db = getDb();
  await db.batch([
    db.delete(contents).where(eq(contents.mapId, mapId)),
    db.delete(nodes).where(eq(nodes.mapId, mapId)),
  ]);
}

export async function listContents(mapId: string, nodeId: string): Promise<ContentDTO[]> {
  await getNodeRow(mapId, nodeId);
  const rows = await getDb()
    .select()
    .from(contents)
    .where(and(eq(contents.mapId, mapId), eq(contents.nodeId, nodeId)))
    .orderBy(asc(contents.createdAt))
    .all();
  return rows.map(toContentDTO);
}

export async function deleteContent(mapId: string, contentId: string) {
  const db = getDb();
  const row = await db
    .select({ id: contents.id })
    .from(contents)
    .where(and(eq(contents.id, contentId), eq(contents.mapId, mapId)))
    .get();
  if (!row) throw new HttpError(404, "content not found");
  await db.delete(contents).where(eq(contents.id, contentId));
  await touchMap(mapId);
}

/** HTML body of an interactive/animation content, for the sandbox route. */
export async function getVisualHtml(contentId: string): Promise<string> {
  const row = await getDb()
    .select({ kind: contents.kind, body: contents.body })
    .from(contents)
    .where(eq(contents.id, contentId))
    .get();
  if (!row || (row.kind !== "interactive" && row.kind !== "animation")) throw new HttpError(404, "content not found");
  return row.body;
}
