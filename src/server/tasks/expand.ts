import { eq, max } from "drizzle-orm";
import { nanoid } from "nanoid";
import { expandOutput } from "@/lib/contracts";
import { getDb } from "../db/client";
import { edges, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { nodeContext, orderTree, runPrompt } from "./common";

const SELF = "self";

export async function runExpand(mapId: string, nodeId: string, emit: Emit, signal?: AbortSignal) {
  const db = getDb();
  const ctx = await nodeContext(mapId, nodeId);
  const { output } = await runPrompt({
    name: "expand",
    mapId,
    vars: { ...ctx.vars, existingChildren: ctx.vars.children },
    schema: expandOutput,
    session: ctx.session,
    hasMaterials: ctx.hasMaterials,
    emit,
    signal,
  });

  const seen = new Set<string>([SELF]);
  const raw = output.children.map((c, i) => {
    let key = c.key;
    for (let k = 2; seen.has(key); k++) key = `${c.key}_${i}_${k}`;
    seen.add(key);
    return { ...c, key, rank: i };
  });
  // parentKey null / unknown → child of the expanded node
  const ordered = orderTree(
    raw.map((c) => ({ ...c, parentKey: c.parentKey === SELF ? null : c.parentKey })),
    (p) => p === SELF,
    SELF,
  );

  const maxRow = await db.select({ m: max(nodes.order) }).from(nodes).where(eq(nodes.mapId, mapId)).get();
  let nextOrder = Number(maxRow?.m ?? -1) + 1;
  const now = Date.now();
  const idOf = new Map<string, string>([[SELF, nodeId]]);
  const depthOf = new Map<string, number>([[SELF, ctx.node.depth]]);
  const nodeRows: (typeof nodes.$inferInsert)[] = [];
  for (const c of ordered) {
    const parent = c.resolvedParent ?? SELF;
    const id = nanoid();
    idOf.set(c.key, id);
    depthOf.set(c.key, depthOf.get(parent)! + 1);
    nodeRows.push({
      id,
      mapId,
      parentId: idOf.get(parent)!,
      title: c.title.trim(),
      summary: c.summary.trim(),
      order: nextOrder++,
      depth: depthOf.get(c.key)!,
      state: "revealed",
      complexity: Math.max(0, Math.min(3, c.complexity)),
      createdAt: now,
    });
  }

  const edgeRows: (typeof edges.$inferInsert)[] = nodeRows.map((n) => ({
    id: nanoid(),
    mapId,
    source: n.parentId!,
    target: n.id,
    kind: "tree" as const,
    label: null,
  }));
  const relSeen = new Set<string>();
  for (const r of output.relations) {
    const s = idOf.get(r.from);
    const t = idOf.get(r.to);
    if (!s || !t || s === t || relSeen.has(`${s}>${t}`)) continue;
    relSeen.add(`${s}>${t}`);
    edgeRows.push({ id: nanoid(), mapId, source: s, target: t, kind: "relation", label: r.label.trim() || null });
  }

  await db.batch([db.insert(nodes).values(nodeRows), db.insert(edges).values(edgeRows)]);
  await touchMap(mapId);
  emit({ type: "activity", text: `+${nodeRows.length}` });
}
