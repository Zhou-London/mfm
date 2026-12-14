import { and, eq, gt, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { auditOutput, expandOutput, MAX_LEVELS } from "@/lib/contracts";
import { enforceDependencies } from "@/lib/dependency";
import { AgentRunError } from "../agent/runner";
import { getDb } from "../db/client";
import { nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { AUDIT_ROUNDS, nodeContext, orderTree, runPrompt, treeWithKeys } from "./common";

const SELF = "self";

const sameTitle = (s: string) => s.trim().toLowerCase();

/** Grow the map past one node: add what can be learned next, building on it. */
export async function runExpand(mapId: string, nodeId: string, emit: Emit, signal?: AbortSignal) {
  const db = getDb();
  const ctx = await nodeContext(mapId, nodeId);
  const { output, sessionId } = await runPrompt({
    name: "expand",
    mapId,
    vars: { ...ctx.vars, existingChildren: ctx.vars.children },
    schema: expandOutput,
    session: ctx.session,
    emit,
    signal,
  });

  // Re-read: the map may have grown while Claude was working.
  const all = (await db.select().from(nodes).where(eq(nodes.mapId, mapId)).all()).sort((a, b) => a.order - b.order);
  const self = all.find((n) => n.id === nodeId);
  if (!self) throw new Error("node no longer exists");
  const taken = new Set(all.map((n) => sameTitle(n.title)));

  // The nodes already on the map, under keys of their own: settled, and only `self` and what is above it
  // can be built on from here.
  const keyOf = new Map(all.map((n, i) => [n.id, n.id === nodeId ? SELF : `m${i}`]));
  const settled = all.map((n) => ({
    key: keyOf.get(n.id)!,
    title: n.title,
    parent: n.parentId ? (keyOf.get(n.parentId) ?? null) : null,
  }));
  const settledKeys = new Set(settled.map((n) => n.key));
  const rootKey = settled.find((n) => n.parent === null)?.key ?? SELF;
  const onPath = new Set<string>();
  for (let cur = settled.find((n) => n.key === SELF); cur && !onPath.has(cur.key); ) {
    onPath.add(cur.key);
    const up = cur.parent;
    cur = up === null ? undefined : settled.find((n) => n.key === up);
  }

  const seen = new Set<string>(settledKeys);
  const raw = output.children
    // A node that is already on the map is not something new to learn.
    .filter((c) => !taken.has(sameTitle(c.title)))
    .map((c, i) => {
      let key = c.key;
      for (let k = 2; seen.has(key); k++) key = `${c.key}_${i}_${k}`;
      seen.add(key);
      return { ...c, key, rank: i };
    });
  if (raw.length === 0) throw new Error("没有可以继续延伸的新内容");

  // parentKey null / unknown → builds directly on the expanded node
  const placed = orderTree(
    raw.map((c) => ({ ...c, parentKey: c.parentKey === SELF ? null : c.parentKey })),
    (p) => p === SELF,
    SELF,
  );
  const requires = new Map(placed.map((c) => [c.key, new Set(c.requires)]));
  /** New nodes that turned out to build on something in another branch: they do not belong here. */
  const left = new Set<string>();

  // Same rule as the whole map: whatever a new node builds on is one of its ancestors.
  const arrange = () => {
    const live = placed.filter((c) => !left.has(c.key));
    const { parentOf } = enforceDependencies(
      live.map((c) => ({ key: c.key, parent: c.resolvedParent ?? SELF, requires: [...requires.get(c.key)!] })),
      SELF,
    );
    return orderTree(
      live.map((c) => {
        const parent = parentOf.get(c.key) ?? SELF;
        return { ...c, parentKey: parent === SELF ? null : parent };
      }),
      (p) => p === SELF,
      SELF,
    );
  };

  // Claude is asked to stay within this branch and to state what each new node builds on, and does not
  // always do either. So the new nodes are audited in place: a requirement among the new nodes is
  // repaired by moving branches; one that sits in another, settled branch cannot be an ancestor here,
  // so that node (and whatever was built on it) is left out. If the audit cannot run, the nodes stand.
  let ordered = arrange();
  try {
    for (let round = 0; round < AUDIT_ROUNDS && ordered.length > 0; round++) {
      const { output: audit } = await runPrompt({
        name: "audit",
        mapId,
        vars: {
          tree: treeWithKeys(
            [
              ...settled,
              ...ordered.map((c) => ({
                key: c.key,
                title: c.title,
                parent: c.resolvedParent ?? SELF,
                note: `(new) — ${c.summary.trim()}`,
              })),
            ],
            rootKey,
          ),
        },
        schema: auditOutput,
        session: sessionId
          ? sessionId.startsWith("agy:")
            ? { mode: "resume", id: sessionId }
            : { mode: "fork", resumeId: sessionId }
          : { mode: "none" },
        emit,
        signal,
      });
      let changed = false;
      for (const m of audit.missing) {
        const own = requires.get(m.key);
        if (!own || left.has(m.key)) continue;
        for (const r of m.requires) {
          if (r === m.key || onPath.has(r)) continue;
          if (requires.has(r)) {
            if (!own.has(r)) {
              own.add(r);
              changed = true;
            }
          } else if (settledKeys.has(r)) {
            left.add(m.key);
            changed = true;
          }
        }
      }
      if (!changed) break;
      for (let grew = true; grew; ) {
        grew = false;
        for (const c of ordered) {
          if (left.has(c.key)) continue;
          const onLeft = (c.resolvedParent && left.has(c.resolvedParent)) || [...requires.get(c.key)!].some((r) => left.has(r));
          if (onLeft) {
            left.add(c.key);
            grew = true;
          }
        }
      }
      const kept = new Set(arrange().map((c) => c.key));
      const gone = ordered.filter((c) => !kept.has(c.key)).map((c) => c.title.trim());
      if (gone.length) emit({ type: "activity", text: `− ${gone.join("、")}` });
      ordered = arrange();
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof AgentRunError && (err.reason === "aborted" || err.reason === "timeout"))) {
      throw err;
    }
    console.error(`[mfm] expand audit skipped for ${mapId}/${nodeId}:`, err instanceof Error ? err.message : err);
  }
  if (ordered.length === 0) throw new Error("没有可以继续延伸的新内容");

  // Learning order: the new nodes come right after the branch they continue.
  const inBranch = new Set<string>([nodeId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of all) {
      if (n.parentId && inBranch.has(n.parentId) && !inBranch.has(n.id)) {
        inBranch.add(n.id);
        grew = true;
      }
    }
  }
  const anchor = Math.max(...all.filter((n) => inBranch.has(n.id)).map((n) => n.order));

  const now = Date.now();
  const idOf = new Map<string, string>([[SELF, nodeId]]);
  const depthOf = new Map<string, number>([[SELF, self.depth]]);
  const nodeRows: (typeof nodes.$inferInsert)[] = ordered.map((c, i) => {
    const parent = c.resolvedParent ?? SELF;
    const id = nanoid();
    idOf.set(c.key, id);
    depthOf.set(c.key, depthOf.get(parent)! + 1);
    return {
      id,
      mapId,
      parentId: idOf.get(parent)!,
      title: c.title.trim(),
      summary: c.summary.trim(),
      order: anchor + 1 + i,
      depth: depthOf.get(c.key)!,
      state: "revealed",
      levels: Math.max(1, Math.min(MAX_LEVELS, c.levels)),
      createdAt: now,
    };
  });

  await db.batch([
    db
      .update(nodes)
      .set({ order: sql`${nodes.order} + ${nodeRows.length}` })
      .where(and(eq(nodes.mapId, mapId), gt(nodes.order, anchor))),
    db.insert(nodes).values(nodeRows),
  ]);
  await touchMap(mapId);
  emit({ type: "activity", text: `+${nodeRows.length}` });
}
