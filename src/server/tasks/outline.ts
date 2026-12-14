import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { auditOutput, MAX_LEVELS, outlineOutput, type MapMode } from "@/lib/contracts";
import { enforceDependencies } from "@/lib/dependency";
import { AgentRunError } from "../agent/runner";
import { getDb } from "../db/client";
import { maps, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { clearMapStructure, getMapRow } from "../maps";
import { AUDIT_ROUNDS, materialPaths, orNone, orderTree, runPrompt, treeWithKeys } from "./common";

export async function runOutline(mapId: string, emit: Emit, signal?: AbortSignal): Promise<void> {
  const db = getDb();
  const map = await getMapRow(mapId);
  const mats = await materialPaths(mapId);
  const initialSessionId = randomUUID();

  try {
    const { output, sessionId: returnedSessionId } = await runPrompt({
      name: "outline",
      mapId,
      vars: {
        topic: map.topic,
        goal: orNone(map.goal),
        mode: map.mode,
        materials: mats.length ? mats.join("\n") : "none",
      },
      schema: outlineOutput,
      session: { mode: "new", id: initialSessionId },
      emit,
      signal,
    });
    const sessionId = returnedSessionId || initialSessionId;

    // unique keys
    const seen = new Set<string>();
    const raw = output.nodes.map((n, i) => {
      let key = n.key;
      for (let k = 2; seen.has(key); k++) key = `${n.key}_${i}_${k}`;
      seen.add(key);
      return { ...n, key };
    });

    // Single root (the topic's title); the list position is the learning order.
    const root = raw.find((n) => n.parentKey === null) ?? raw[0];
    const listed = raw.map((n, i) => ({
      ...n,
      parentKey: n.key === root.key ? null : n.parentKey,
      rank: n.key === root.key ? -1 : i,
    }));
    const placed = orderTree(listed, () => false, root.key);
    const requires = new Map(placed.map((n) => [n.key, new Set(n.requires)]));

    /**
     * The map's rule: whatever a node builds on is one of its ancestors. Starting from the tree Claude
     * drew, move branches until every stated requirement holds.
     */
    const arrange = (tighten: boolean) => {
      const { parentOf } = enforceDependencies(
        placed.map((n) => ({ key: n.key, parent: n.resolvedParent, requires: [...requires.get(n.key)!] })),
        root.key,
        { tighten },
      );
      return orderTree(
        placed.map((n) => ({ ...n, parentKey: parentOf.get(n.key) ?? null })),
        () => false,
        root.key,
      );
    };

    // Stated requirements can be incomplete: a node may lean on an ancestor without saying so. So the
    // tree is tightened only as a proposal, which Claude audits; whatever it finds missing is added and
    // the tree arranged again. If the audit cannot run, the untightened tree (Claude's own chains) stands.
    let ordered = arrange(false);
    try {
      for (let round = 0; round < AUDIT_ROUNDS; round++) {
        const proposal = arrange(true);
        const { output: audit } = await runPrompt({
          name: "audit",
          mapId,
          vars: {
            tree: treeWithKeys(
              proposal.map((n) => ({ key: n.key, title: n.title, parent: n.resolvedParent })),
              root.key,
            ),
          },
          schema: auditOutput,
          session: { mode: "resume", id: sessionId },
          emit,
          signal,
        });
        let added = 0;
        for (const m of audit.missing) {
          const own = requires.get(m.key);
          if (!own || m.key === root.key) continue;
          for (const r of m.requires) {
            if (r === m.key || r === root.key || !requires.has(r) || own.has(r)) continue;
            own.add(r);
            added++;
          }
        }
        ordered = arrange(true);
        if (added === 0) break;
        emit({ type: "activity", text: `+${added} dependencies` });
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof AgentRunError && (err.reason === "aborted" || err.reason === "timeout"))) {
        throw err;
      }
      console.error(`[mfm] outline audit skipped for ${mapId}:`, err instanceof Error ? err.message : err);
      ordered = arrange(false);
    }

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
      // progressive: the title and the first thing to learn; the rest unlocks as the learner goes
      state: mode === "full" || i <= 1 ? "revealed" : "hidden",
      // the root is the map's title: nothing to learn, so no levels
      levels: n.resolvedParent ? Math.max(1, Math.min(MAX_LEVELS, n.levels)) : 0,
      createdAt: now,
    }));

    await clearMapStructure(mapId);
    await db.batch([
      db.insert(nodes).values(nodeRows),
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
