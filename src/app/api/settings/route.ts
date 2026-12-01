import { connection } from "next/server";
import { settingsBody } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { getSettings, saveSettings } from "@/server/settings";

export async function GET() {
  await connection();
  return handle(async () => Response.json(getSettings()));
}

export async function PUT(req: Request) {
  return handle(async () => Response.json(saveSettings(await readJson(req, settingsBody))));
}
