import { connection } from "next/server";
import { patchMapBody } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { deleteMap, getMapDetail, patchMap } from "@/server/maps";


type Ctx = { params: Promise<{ mapId: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  await connection();
  return handle(async () => {
    const { mapId } = await ctx.params;
    return Response.json(await getMapDetail(mapId));
  });
}

export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { mapId } = await ctx.params;
    const body = await readJson(req, patchMapBody);
    return Response.json(await patchMap(mapId, body));
  });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const { mapId } = await ctx.params;
    await deleteMap(mapId);
    return Response.json({ ok: true });
  });
}
