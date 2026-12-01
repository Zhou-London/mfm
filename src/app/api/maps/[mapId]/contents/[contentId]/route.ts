import { handle } from "@/server/http";
import { deleteContent } from "@/server/maps";


export async function DELETE(_req: Request, ctx: { params: Promise<{ mapId: string; contentId: string }> }) {
  return handle(async () => {
    const { mapId, contentId } = await ctx.params;
    await deleteContent(mapId, contentId);
    return Response.json({ ok: true });
  });
}
