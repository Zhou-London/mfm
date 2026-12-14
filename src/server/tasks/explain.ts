import { and, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { answerOutput, lessonOutput } from "@/lib/contracts";
import { getDb } from "../db/client";
import { contents } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { lessonText, nodeContext, runPrompt } from "./common";

/** Write one level of a node's lesson. Writing a level again replaces its text. */
export async function runLesson(mapId: string, nodeId: string, level: number, emit: Emit, signal?: AbortSignal) {
  const db = getDb();
  const ctx = await nodeContext(mapId, nodeId);
  const { output } = await runPrompt({
    name: "explain",
    mapId,
    vars: { ...ctx.vars, level: String(level), earlier: await lessonText(nodeId, level - 1) },
    schema: lessonOutput,
    session: ctx.session,
    stream: "markdown",
    emit,
    signal,
  });
  await db.batch([
    db
      .delete(contents)
      .where(and(eq(contents.nodeId, nodeId), eq(contents.kind, "explanation"), eq(contents.level, level))),
    db.insert(contents).values({
      id: nanoid(),
      mapId,
      nodeId,
      kind: "explanation",
      level,
      title: ctx.node.title,
      body: output.markdown,
      createdAt: Date.now(),
    }),
  ]);
  await touchMap(mapId);
}

/** Answer a question about a node, in the voice of the levels the learner has reached. */
export async function runAnswer(mapId: string, nodeId: string, question: string, emit: Emit, signal?: AbortSignal) {
  const ctx = await nodeContext(mapId, nodeId);
  const reached = Math.min(ctx.node.stars + 1, ctx.node.levels);
  const { output } = await runPrompt({
    name: "answer",
    mapId,
    vars: { ...ctx.vars, question, earlier: await lessonText(nodeId, reached) },
    schema: answerOutput,
    session: ctx.session,
    stream: "markdown",
    emit,
    signal,
  });
  await getDb().insert(contents).values({
    id: nanoid(),
    mapId,
    nodeId,
    kind: "explanation",
    level: null,
    title: output.title.trim(),
    body: output.markdown,
    createdAt: Date.now(),
  });
  await touchMap(mapId);
}

/** The root is the map's title: instead of a lesson it gets an overview of the map. A new one replaces the old. */
export async function runOverview(mapId: string, nodeId: string, emit: Emit, signal?: AbortSignal) {
  const db = getDb();
  const ctx = await nodeContext(mapId, nodeId);
  const { output } = await runPrompt({
    name: "overview",
    mapId,
    vars: ctx.vars,
    schema: lessonOutput,
    session: ctx.session,
    stream: "markdown",
    emit,
    signal,
  });
  // Answers to questions about the root are also explanations without a level; they carry their own
  // title, the overview carries the root's.
  await db.batch([
    db
      .delete(contents)
      .where(
        and(
          eq(contents.nodeId, nodeId),
          eq(contents.kind, "explanation"),
          isNull(contents.level),
          eq(contents.title, ctx.node.title),
        ),
      ),
    db.insert(contents).values({
      id: nanoid(),
      mapId,
      nodeId,
      kind: "explanation",
      level: null,
      title: ctx.node.title,
      body: output.markdown,
      createdAt: Date.now(),
    }),
  ]);
  await touchMap(mapId);
}
