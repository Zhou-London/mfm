import { and, asc, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { quizOutput, type QuizOutput } from "@/lib/contracts";
import { getDb } from "../db/client";
import { contents, nodes } from "../db/schema";
import type { Emit } from "../jobs";
import { touchMap } from "../maps";
import { lessonText, nodeContext, runPrompt } from "./common";

const NONE = "none";
/** Fewer usable cards than this is not a quiz. */
const MIN_CARDS = 2;

/** What the quiz is about: the lesson's levels, or — for a node learned before lessons had levels — its explanations. */
async function lessonOf(nodeId: string, levels: number): Promise<string> {
  const lesson = await lessonText(nodeId, levels);
  if (lesson !== NONE) return lesson;
  const rows = await getDb()
    .select({ body: contents.body })
    .from(contents)
    .where(and(eq(contents.nodeId, nodeId), eq(contents.kind, "explanation"), isNull(contents.level)))
    .orderBy(asc(contents.createdAt))
    .all();
  if (rows.length === 0) throw new Error("这个节点还没有讲解，无法出题");
  return rows.map((r) => r.body.trim()).join("\n\n");
}

/** A card the app can check: its answer points at one of its options, and no two options read the same. */
function usable(card: QuizOutput["cards"][number]): boolean {
  const options = card.options.map((o) => o.trim());
  return card.answer < options.length && new Set(options).size === options.length;
}

/** Write the quiz that follows a node's last level. A new quiz replaces the old one and has to be passed again. */
export async function runQuiz(mapId: string, nodeId: string, emit: Emit, signal?: AbortSignal) {
  const db = getDb();
  const ctx = await nodeContext(mapId, nodeId);
  const { output } = await runPrompt({
    name: "quiz",
    mapId,
    vars: { ...ctx.vars, lesson: await lessonOf(nodeId, ctx.node.levels) },
    schema: quizOutput,
    session: ctx.session,
    emit,
    signal,
  });
  const cards = output.cards.filter(usable);
  if (cards.length < MIN_CARDS) throw new Error("生成的测验不可用，请重试");
  const quiz: QuizOutput = { cards };
  await db.batch([
    db.delete(contents).where(and(eq(contents.nodeId, nodeId), eq(contents.kind, "quiz"))),
    db.insert(contents).values({
      id: nanoid(),
      mapId,
      nodeId,
      kind: "quiz",
      level: null,
      title: "测验",
      body: JSON.stringify(quiz),
      createdAt: Date.now(),
    }),
    db.update(nodes).set({ quizPassed: false }).where(eq(nodes.id, nodeId)),
  ]);
  await touchMap(mapId);
  emit({ type: "activity", text: `${cards.length} cards` });
}
