import fs from "node:fs";
import { and, asc, eq } from "drizzle-orm";
import type { ZodType } from "zod";
import { PERMISSIONS, type PermissionKey } from "@/lib/contracts";
import { loadConfig, loadPrompt, mapDir, type PromptName } from "../config";
import { runClaude, type ClaudeSession } from "../claude/runner";
import { getDb } from "../db/client";
import { maps, materials, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { getMapRow, getNodeRow } from "../maps";

/**
 * Tools for one run, from the permission settings. Reading only makes sense when the map has
 * materials; a prompt's front matter `tools` replaces the reading set but can never bring back a
 * tool whose switch is off.
 */
function toolsFor(promptTools: string[] | undefined, hasMaterials: boolean) {
  const { permissions } = loadConfig();
  const keys = Object.keys(PERMISSIONS) as PermissionKey[];
  const off = new Set<string>(keys.filter((k) => !permissions[k]).flatMap((k) => PERMISSIONS[k]));
  const tools = new Set<string>(
    promptTools ?? (hasMaterials && permissions.readMaterials ? PERMISSIONS.readMaterials : []),
  );
  if (permissions.webSearch) PERMISSIONS.webSearch.forEach((t) => tools.add(t));
  if (permissions.webFetch) PERMISSIONS.webFetch.forEach((t) => tools.add(t));
  return [...tools].filter((t) => !off.has(t));
}
const NONE = "none";

export async function materialPaths(mapId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ path: materials.path })
    .from(materials)
    .where(eq(materials.mapId, mapId))
    .orderBy(asc(materials.createdAt))
    .all();
  return rows.map((r) => r.path);
}

export function ensureMapDir(mapId: string): string {
  const dir = mapDir(mapId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Run one prompt from config/prompts through Claude and return the validated output. */
export async function runPrompt<T>(opts: {
  name: PromptName;
  mapId: string;
  vars: Record<string, unknown>;
  schema: ZodType<T>;
  session: ClaudeSession;
  hasMaterials: boolean;
  emit: Emit;
  signal?: AbortSignal;
}): Promise<{ output: T; sessionId: string }> {
  const prompt = loadPrompt(opts.name, opts.vars);
  const system = loadPrompt("system");
  return runClaude({
    cwd: ensureMapDir(opts.mapId),
    prompt: prompt.text,
    appendSystemPrompt: system.text,
    schema: opts.schema,
    model: prompt.model ?? system.model,
    effort: prompt.effort ?? system.effort,
    tools: toolsFor(prompt.tools, opts.hasMaterials),
    timeoutSec: prompt.timeoutSec,
    session: opts.session,
    onEvent: (e) => opts.emit(e),
    signal: opts.signal,
  });
}

function bulletList(items: { title: string; summary?: string }[]): string {
  if (items.length === 0) return NONE;
  return items.map((i) => (i.summary ? `- ${i.title}: ${i.summary}` : `- ${i.title}`)).join("\n");
}

export interface NodeContext {
  map: typeof maps.$inferSelect;
  node: typeof nodes.$inferSelect;
  hasMaterials: boolean;
  session: ClaudeSession;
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
      path: chain.map((n) => n.title).join(" › "),
      title: node.title,
      summary: node.summary || NONE,
      parent: parent ? `${parent.title}: ${parent.summary}` : NONE,
      children: bulletList(children),
      siblings: bulletList(siblings.map((s) => ({ title: s.title }))),
    },
  };
}

export const orNone = (s: string | undefined | null) => (s && s.trim() ? s.trim() : NONE);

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
