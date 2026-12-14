import fs from "node:fs";
import { and, asc, eq } from "drizzle-orm";
import type { ZodType } from "zod";
import type { PromptName } from "@/lib/contracts";
import { loadPrompt, mapDir } from "../config";
import { runAgent, type AgentSession } from "../agent/runner";
import { getDb } from "../db/client";
import { contents, maps, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { getMapRow, getNodeRow } from "../maps";
import { prepareMaterialPaths } from "../materials";

const NONE = "none";

export async function materialPaths(mapId: string): Promise<string[]> {
  return prepareMaterialPaths(mapId);
}

export function ensureMapDir(mapId: string): string {
  const dir = mapDir(mapId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Run one prompt from config/prompts through the configured agent CLI (`agy` or `claude`). */
export async function runPrompt<T>(opts: {
  name: Exclude<PromptName, "system">;
  mapId: string;
  vars: Record<string, unknown>;
  schema: ZodType<T>;
  session: AgentSession;
  /** top-level string field of the output to stream to the learner while it is written */
  stream?: string;
  emit: Emit;
  signal?: AbortSignal;
}): Promise<{ output: T; sessionId: string }> {
  return runAgent({
    cwd: ensureMapDir(opts.mapId),
    prompt: loadPrompt(opts.name, opts.vars),
    appendSystemPrompt: loadPrompt("system"),
    schema: opts.schema,
    session: opts.session,
    streamField: opts.stream,
    onEvent: (e) => opts.emit(e),
    signal: opts.signal,
  });
}

function bulletList(items: { title: string; summary?: string }[]): string {
  if (items.length === 0) return NONE;
  return items.map((i) => (i.summary ? `- ${i.title}: ${i.summary}` : `- ${i.title}`)).join("\n");
}

/** The whole map as an indented outline (a child builds on its parent); the current node is marked. */
function outlineOf(all: (typeof nodes.$inferSelect)[], currentId: string): string {
  const kids = new Map<string | null, typeof all>();
  for (const n of all) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const lines: string[] = [];
  const visit = (n: (typeof all)[number], depth: number) => {
    lines.push(`${"  ".repeat(depth)}- ${n.title}${n.id === currentId ? "  ← this node" : ""}`);
    for (const c of kids.get(n.id) ?? []) visit(c, depth + 1);
  };
  for (const root of kids.get(null) ?? []) visit(root, 0);
  return lines.join("\n");
}

export interface NodeContext {
  map: typeof maps.$inferSelect;
  node: typeof nodes.$inferSelect;
  hasMaterials: boolean;
  session: AgentSession;
  vars: Record<string, string>;
}

/** Everything a node-level prompt needs to stand on its own (even without the map session). */
export async function nodeContext(mapId: string, nodeId: string): Promise<NodeContext> {
  const map = await getMapRow(mapId);
  const node = await getNodeRow(mapId, nodeId);
  const all = await getDb()
    .select()
    .from(nodes)
    .where(and(eq(nodes.mapId, mapId)))
    .orderBy(asc(nodes.order))
    .all();
  const byId = new Map(all.map((n) => [n.id, n]));

  const chain: typeof all = [];
  const seen = new Set<string>();
  for (let cur: (typeof all)[number] | undefined = node; cur && !seen.has(cur.id); ) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  const parent = node.parentId ? byId.get(node.parentId) : undefined;
  const children = all.filter((n) => n.parentId === node.id);
  const siblings = all.filter((n) => n.id !== node.id && n.parentId === node.parentId && node.parentId !== null);
  // The root is the map's title; everything between it and the node is what the node builds on.
  const prerequisites = chain.slice(1, -1);
  const mats = await materialPaths(mapId);

  return {
    map,
    node,
    hasMaterials: mats.length > 0,
    session: map.claudeSessionId ? { mode: "fork", resumeId: map.claudeSessionId } : { mode: "none" },
    vars: {
      topic: map.topic,
      goal: map.goal || NONE,
      materials: mats.length ? mats.join("\n") : NONE,
      role: node.parentId === null ? "root" : "node",
      path: chain.map((n) => n.title).join(" › "),
      title: node.title,
      summary: node.summary || NONE,
      levels: String(node.levels),
      parent: parent && parent.parentId !== null ? `${parent.title}: ${parent.summary}` : NONE,
      prerequisites: bulletList(prerequisites),
      children: bulletList(children),
      siblings: bulletList(siblings.map((s) => ({ title: s.title }))),
      map: outlineOf(all, node.id),
    },
  };
}

/**
 * A node's lesson as the learner reads it: the text of each level from 1 to `upTo` that has been
 * written (the newest, if a level was written more than once), each under a "### Level k" line.
 * `none` when there is nothing.
 */
export async function lessonText(nodeId: string, upTo: number): Promise<string> {
  const rows = await getDb()
    .select({ level: contents.level, body: contents.body })
    .from(contents)
    .where(and(eq(contents.nodeId, nodeId), eq(contents.kind, "explanation")))
    .orderBy(asc(contents.createdAt))
    .all();
  const byLevel = new Map<number, string>();
  for (const r of rows) {
    if (r.level !== null && r.level <= upTo) byLevel.set(r.level, r.body);
  }
  if (byLevel.size === 0) return NONE;
  return [...byLevel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([level, body]) => `### Level ${level}\n${body.trim()}`)
    .join("\n\n");
}

/** How many times an arranged tree is handed back to Claude to look for dependencies off a node's path. */
export const AUDIT_ROUNDS = 2;

/** An arranged tree as an indented list of `key · title`, for the audit. `note` is appended to a line. */
export function treeWithKeys(
  items: { key: string; title: string; parent: string | null; note?: string }[],
  rootKey: string,
): string {
  const kids = new Map<string, typeof items>();
  for (const n of items) {
    if (n.parent !== null) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  }
  const lines: string[] = [];
  const visit = (n: (typeof items)[number], depth: number) => {
    lines.push(`${"  ".repeat(depth)}- ${n.key} · ${n.title.trim()}${n.note ? ` ${n.note}` : ""}`);
    for (const c of kids.get(n.key) ?? []) visit(c, depth + 1);
  };
  const root = items.find((n) => n.key === rootKey);
  if (root) visit(root, 0);
  return lines.join("\n");
}

export const orNone =(s: string | undefined | null) => (s && s.trim() ? s.trim() : NONE);

/**
 * Order items so every parent precedes its children, otherwise following `rank` (stable).
 * Items whose parent is unknown or part of a cycle are attached to `fallbackParent`.
 * Returns items with resolved parent key.
 */
export function orderTree<T extends { key: string; parentKey: string | null; rank: number }>(
  items: T[],
  isExternal: (parentKey: string) => boolean,
  fallbackParent: string | null,
): (T & { resolvedParent: string | null })[] {
  const keys = new Set(items.map((i) => i.key));
  const pending = [...items]
    .map((it, idx) => {
      let parent =
        it.parentKey !== null && it.parentKey !== it.key && (keys.has(it.parentKey) || isExternal(it.parentKey))
          ? it.parentKey
          : fallbackParent;
      if (parent === it.key) parent = null;
      return { it, idx, parent };
    })
    .sort((a, b) => a.it.rank - b.it.rank || a.idx - b.idx);
  const placed = new Set<string>();
  const out: (T & { resolvedParent: string | null })[] = [];
  const ready = (p: string | null) => p === null || placed.has(p) || (!keys.has(p) && isExternal(p));
  while (pending.length) {
    let i = pending.findIndex((p) => ready(p.parent));
    if (i < 0) {
      // cycle: break it by re-parenting the first remaining item
      i = 0;
      pending[0].parent = fallbackParent === pending[0].it.key ? null : fallbackParent;
    }
    const [p] = pending.splice(i, 1);
    placed.add(p.it.key);
    out.push({ ...p.it, resolvedParent: p.parent });
  }
  return out;
}
