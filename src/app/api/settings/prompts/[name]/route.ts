import { connection } from "next/server";
import { PROMPT_NAMES, promptBody, type PromptName } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { HttpError } from "@/server/maps";
import { getPrompt, resetPrompt, savePrompt } from "@/server/settings";

type Ctx = { params: Promise<{ name: string }> };

async function promptName(ctx: Ctx): Promise<PromptName> {
  const { name } = await ctx.params;
  if (!(PROMPT_NAMES as readonly string[]).includes(name)) throw new HttpError(404, "unknown prompt");
  return name as PromptName;
}

export async function GET(_req: Request, ctx: Ctx) {
  await connection();
  return handle(async () => Response.json(getPrompt(await promptName(ctx))));
}

export async function PUT(req: Request, ctx: Ctx) {
  return handle(async () => {
    const name = await promptName(ctx);
    const { source } = await readJson(req, promptBody);
    return Response.json(savePrompt(name, source));
  });
}

/** Restore the shipped default. */
export async function DELETE(_req: Request, ctx: Ctx) {
  return handle(async () => Response.json(resetPrompt(await promptName(ctx))));
}
