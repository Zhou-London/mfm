import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { outlineOutput, type MapMode } from "@/lib/contracts";
import { getDb } from "../db/client";
import { edges, maps, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { clearMapStructure, getMapRow } from "../maps";
import { materialPaths, orNone, orderTree, runPrompt } from "./common";

export async function runOutline(mapId: string, emit: Emit, signal?: AbortSignal): Promise<void> {
  const db = getDb();
  const map = await getMapRow(mapId);
  const mats = await materialPaths(mapId);
  const sessionId = randomUUID();

  try {
    const { output } = await runPrompt({
      name: "outline",
      mapId,
      vars: {
        topic: map.topic,
        goal: orNone(map.goal),
        mode: map.mode,
        materials: mats.length ? mats.join("\n") : "none",
      },
      schema: outlineOutput,
      session: { mode: "new", id: sessionId },
      hasMaterials: mats.length > 0,
      emit,
      signal,
    });

    // unique keys
    const seen = new Set<string>();
    const raw = output.nodes.map((n, i) => {
      let key = n.key;
      for (let k = 2; seen.has(key); k++) key = `${n.key}_${i}_${k}`;
      seen.add(key);
      return { ...n, key };
    });

    // single root: the parentless node with the lowest order (or simply the lowest order)
    const byOrder = [...raw].sort((a, b) => a.order - b.order);
    const root = byOrder.find((n) => n.parentKey === null) ?? byOrder[0];
    const items = raw.map((n) => ({
      ...n,
      parentKey: n.key === root.key ? null : n.parentKey,
      rank: n.key === root.key ? -1 : n.order,
    }));
    const ordered = orderTree(items, () => false, root.key);

    const now = Date.now();
    const idOf = new Map(ordered.map((n) => [n.key, nanoid()]));
    const depthOf = new Map<string, number>();
    for (const n of ordered) {
      depthOf.set(n.key, n.resolvedParent ? (depthOf.get(n.resolvedParent) ?? 0) + 1 : 0);
    }
    const mode: MapMode = map.mode;
    const nodeRows: (typeof nodes.$inferInsert)[] = ordered.map((n, i) => ({
      id: idOf.get(n.key)!,
      mapId,
      parentId: n.resolvedParent ? idOf.get(n.resolvedParent)! : null,
      title: n.title.trim(),
      summary: n.summary.trim(),
      order: i,
      depth: depthOf.get(n.key)!,
      state: mode === "full" || i <= 1 ? "revealed" : "hidden",
      complexity: Math.max(0, Math.min(3, n.complexity)),
      createdAt: now,
    }));

    const edgeRows: (typeof edges.$inferInsert)[] = [];
    for (const n of nodeRows) {
      if (n.parentId) {
        edgeRows.push({ id: nanoid(), mapId, source: n.parentId, target: n.id, kind: "tree", label: null });
      }
    }
    const relSeen = new Set<string>();
    for (const r of output.relations) {
      const s = idOf.get(r.from);
      const t = idOf.get(r.to);
      if (!s || !t || s === t || relSeen.has(`${s}>${t}`)) continue;
      relSeen.add(`${s}>${t}`);
      edgeRows.push({ id: nanoid(), mapId, source: s, target: t, kind: "relation", label: r.label.trim() || null });
    }

    await clearMapStructure(mapId);
    await db.batch([
      db.insert(nodes).values(nodeRows),
      ...(edgeRows.length ? [db.insert(edges).values(edgeRows)] : []),
      db
        .update(maps)
        .set({ title: output.title.trim() || map.title, status: "ready", claudeSessionId: sessionId, updatedAt: Date.now() })
        .where(eq(maps.id, mapId)),
    ]);
    emit({ type: "activity", text: `${nodeRows.length} nodes` });
  } catch (err) {
    await db
      .update(maps)
      .set({ status: "error", updatedAt: Date.now() })
      .where(eq(maps.id, mapId))
      .catch(() => {});
    throw err;
  }
}
