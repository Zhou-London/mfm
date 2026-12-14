import { nanoid } from "nanoid";
import { visualizeOutput } from "@/lib/contracts";
import { getDb } from "../db/client";
import { contents } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { nodeContext, orNone, runPrompt } from "./common";

export async function runVisualize(
  mapId: string,
  nodeId: string,
  kind: "interactive" | "animation",
  hint: string | undefined,
  emit: Emit,
  signal?: AbortSignal,
) {
  const ctx = await nodeContext(mapId, nodeId);
  // `runtime` comes from the prompt's frontmatter `vars`
  const { output } = await runPrompt({
    name: "visualize",
    mapId,
    vars: { ...ctx.vars, kind, hint: orNone(hint) },
    schema: visualizeOutput,
    session: ctx.session,
    // half an HTML document cannot be shown, but how much of it exists can
    stream: "html",
    emit,
    signal,
  });
  await getDb().insert(contents).values({
    id: nanoid(),
    mapId,
    nodeId,
    kind,
    title: output.title.trim(),
    body: output.html,
    createdAt: Date.now(),
  });
  await touchMap(mapId);
}
