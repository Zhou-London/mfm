import { nanoid } from "nanoid";
import { explainOutput } from "@/lib/contracts";
import { getDb } from "../db/client";
import { contents } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { nodeContext, orNone, runPrompt } from "./common";

export async function runExplain(mapId: string, nodeId: string, question: string | undefined, emit: Emit, signal?: AbortSignal) {
  const ctx = await nodeContext(mapId, nodeId);
  const { output } = await runPrompt({
    name: "explain",
    mapId,
    vars: { ...ctx.vars, question: orNone(question) },
    schema: explainOutput,
    session: ctx.session,
    hasMaterials: ctx.hasMaterials,
    emit,
    signal,
  });
  await getDb().insert(contents).values({
    id: nanoid(),
    mapId,
    nodeId,
    kind: "explanation",
    title: output.title.trim(),
    body: output.markdown,
    createdAt: Date.now(),
  });
  await touchMap(mapId);
}
