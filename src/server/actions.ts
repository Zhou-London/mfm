import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { createMapFields, type ExplainBody, type JobDTO, type MapDetail } from "@/lib/contracts";
import { mapDir } from "./config";
import { getDb } from "./db/client";
import { maps, materials } from "./db/schema";
import { abortJobsForMap, startJob } from "./jobs";
import { clearMapStructure, getMapDetail, getMapRow, getNodeRow, HttpError } from "./maps";
import { ensurePdfExtracted } from "./materials";
import { closeWarmAgyForDir } from "./agy/runner";
import { runAnswer, runLesson, runOverview } from "./tasks/explain";
import { runExpand } from "./tasks/expand";
import { runOutline } from "./tasks/outline";
import { runQuiz } from "./tasks/quiz";
import { runVisualize } from "./tasks/visualize";

const MAX_FILE_BYTES = 50 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** Windows-safe file name: strips reserved characters, control chars and trailing dots/spaces. */
export function sanitizeFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/"));
  let s = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  if (!s) s = "file";
  if (s.length > 120) {
    const ext = path.extname(s).slice(0, 16);
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s;
}

function uniqueName(dir: string, name: string, taken: Set<string>): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let i = 2; taken.has(candidate.toLowerCase()) || fs.existsSync(path.join(dir, candidate)); i++) {
    candidate = `${stem} (${i})${ext}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function startOutline(mapId: string): Promise<JobDTO> {
  return startJob({ kind: "outline", mapId, nodeId: null }, (emit, signal) => runOutline(mapId, emit, signal));
}

export async function createMap(form: FormData): Promise<{ map: MapDetail; jobId: string }> {
  const fields = createMapFields.parse({
    topic: form.get("topic") ?? undefined,
    goal: form.get("goal") ?? undefined,
    mode: form.get("mode") || undefined,
  });
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) throw new HttpError(413, `file too large: ${f.name}`);
  }

  const id = nanoid(12);
  const now = Date.now();
  const db = getDb();
  await db.insert(maps).values({
    id,
    title: fields.topic.slice(0, 80),
    topic: fields.topic,
    goal: fields.goal,
    mode: fields.mode,
    status: "generating",
    claudeSessionId: null,
    createdAt: now,
    updatedAt: now,
  });

  try {
    const matDir = path.join(mapDir(id), "materials");
    fs.mkdirSync(matDir, { recursive: true });
    const taken = new Set<string>();
    for (const f of files) {
      const name = uniqueName(matDir, sanitizeFileName(f.name), taken);
      await fs.promises.writeFile(path.join(matDir, name), Buffer.from(await f.arrayBuffer()));
      const ext = path.extname(name).toLowerCase();
      const mime = f.type || MIME_BY_EXT[ext] || "application/octet-stream";
      const relPath = `materials/${name}`;
      await db.insert(materials).values({
        id: nanoid(),
        mapId: id,
        name,
        path: relPath,
        mime,
        size: f.size,
        createdAt: Date.now(),
      });
      if (mime === "application/pdf" || ext === ".pdf") {
        await ensurePdfExtracted(mapDir(id), relPath);
      }
    }
  } catch (err) {
    await db.delete(maps).where(eq(maps.id, id));
    await fs.promises.rm(mapDir(id), { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  const job = await startOutline(id);
  return { map: await getMapDetail(id), jobId: job.id };
}

export async function regenerateMap(mapId: string): Promise<JobDTO> {
  await getMapRow(mapId);
  // Stop node jobs (and a previous outline) first so they cannot write against the cleared structure.
  await abortJobsForMap(mapId);
  await closeWarmAgyForDir(mapDir(mapId));
  await clearMapStructure(mapId);
  await getDb()
    .update(maps)
    .set({ status: "generating", claudeSessionId: null, updatedAt: Date.now() })
    .where(eq(maps.id, mapId));
  return startOutline(mapId);
}

async function readyNode(mapId: string, nodeId: string) {
  const m = await getMapRow(mapId);
  if (m.status !== "ready") throw new HttpError(409, "map is not ready");
  return getNodeRow(mapId, nodeId);
}

/**
 * Write a level of a node's lesson, or answer a question about the node. The root is the map's title
 * and has no lesson: without a question it gets its overview.
 */
export async function startExplain(mapId: string, nodeId: string, what: ExplainBody): Promise<JobDTO> {
  const node = await readyNode(mapId, nodeId);
  const question = what.question?.trim();
  if (question) {
    return startJob({ kind: "explain", mapId, nodeId, dedupeKey: `q:${question}` }, (emit, signal) =>
      runAnswer(mapId, nodeId, question, emit, signal),
    );
  }
  const level = what.level;
  if (node.parentId === null) {
    if (level !== undefined) throw new HttpError(400, "the root has no lesson levels");
    return startJob({ kind: "explain", mapId, nodeId, dedupeKey: "overview" }, (emit, signal) =>
      runOverview(mapId, nodeId, emit, signal),
    );
  }
  if (level === undefined) throw new HttpError(400, "level or question is required");
  if (level > node.levels) throw new HttpError(400, "this node has no such level");
  // Levels are read in order: each one starts from what the one before it gave the learner.
  if (level > node.stars + 1) throw new HttpError(409, "finish the earlier levels first");
  return startJob({ kind: "explain", mapId, nodeId, level, dedupeKey: `level:${level}` }, (emit, signal) =>
    runLesson(mapId, nodeId, level, emit, signal),
  );
}

/** Write the quiz of a node whose lesson has been finished. */
export async function startQuiz(mapId: string, nodeId: string): Promise<JobDTO> {
  const node = await readyNode(mapId, nodeId);
  if (node.parentId === null) throw new HttpError(400, "the root is not a node to learn");
  if (node.stars < node.levels) throw new HttpError(409, "the quiz comes after the last level");
  return startJob({ kind: "quiz", mapId, nodeId }, (emit, signal) => runQuiz(mapId, nodeId, emit, signal));
}

export async function startExpand(mapId: string, nodeId: string): Promise<JobDTO> {
  await readyNode(mapId, nodeId);
  return startJob({ kind: "expand", mapId, nodeId }, (emit, signal) => runExpand(mapId, nodeId, emit, signal));
}

export async function startVisualize(
  mapId: string,
  nodeId: string,
  kind: "interactive" | "animation",
  hint?: string,
): Promise<JobDTO> {
  await readyNode(mapId, nodeId);
  return startJob({ kind: "visualize", mapId, nodeId, dedupeKey: `${kind}:${hint?.trim() ?? ""}` }, (emit, signal) => runVisualize(mapId, nodeId, kind, hint, emit, signal));
}
