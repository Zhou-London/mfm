import type {
  JobDTO,
  PromptDTO,
  PromptName,
  SettingsBody,
  SettingsDTO,
  MapDetail,
  MapMode,
  NodeDTO,
  PatchNodeBody,
} from "@/lib/contracts";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export const fetcher = <T>(url: string) => request<T>(url);

export const keys = {
  maps: "/api/maps",
  map: (mapId: string) => `/api/maps/${mapId}`,
  contents: (mapId: string, nodeId: string) => `/api/maps/${mapId}/nodes/${nodeId}/contents`,
  settings: "/api/settings",
  prompt: (name: PromptName) => `/api/settings/prompts/${name}`,
};

const node = (mapId: string, nodeId: string) => `/api/maps/${mapId}/nodes/${nodeId}`;

export const api = {
  saveSettings: (body: SettingsBody) => request<SettingsDTO>(keys.settings, json("PUT", body)),
  savePrompt: (name: PromptName, source: string) =>
    request<PromptDTO>(keys.prompt(name), json("PUT", { source })),
  resetPrompt: (name: PromptName) => request<PromptDTO>(keys.prompt(name), json("DELETE")),
  createMap: (form: FormData) =>
    request<{ map: MapDetail; jobId: string }>(keys.maps, { method: "POST", body: form }),
  patchMap: (mapId: string, body: { title?: string; mode?: MapMode }) =>
    request<MapDetail>(keys.map(mapId), json("PATCH", body)),
  deleteMap: (mapId: string) => request<{ ok: true }>(keys.map(mapId), json("DELETE")),
  regenerate: (mapId: string) =>
    request<{ jobId: string }>(`${keys.map(mapId)}/regenerate`, json("POST")),
  reveal: (mapId: string, scope: "next" | "all") =>
    request<{ revealed: string[] }>(`${keys.map(mapId)}/reveal`, json("POST", { scope })),
  /** Set a node's stars (one more, or fewer), or record that its quiz was passed. */
  setProgress: (mapId: string, nodeId: string, body: PatchNodeBody) =>
    request<{ node: NodeDTO; revealed: string[] }>(node(mapId, nodeId), json("PATCH", body)),
  /** Write a level of the node's lesson, or answer a question about it; neither = the root's overview. */
  explain: (mapId: string, nodeId: string, what: { level?: number; question?: string } = {}) =>
    request<{ jobId: string }>(`${node(mapId, nodeId)}/explain`, json("POST", what)),
  quiz: (mapId: string, nodeId: string) =>
    request<{ jobId: string }>(`${node(mapId, nodeId)}/quiz`, json("POST")),
  expand: (mapId: string, nodeId: string) =>
    request<{ jobId: string }>(`${node(mapId, nodeId)}/expand`, json("POST")),
  visualize: (mapId: string, nodeId: string, kind: "interactive" | "animation", hint?: string) =>
    request<{ jobId: string }>(
      `${node(mapId, nodeId)}/visualize`,
      json("POST", hint ? { kind, hint } : { kind }),
    ),
  deleteContent: (mapId: string, contentId: string) =>
    request<{ ok: true }>(`${keys.map(mapId)}/contents/${contentId}`, json("DELETE")),
  job: (jobId: string) => request<JobDTO>(`/api/jobs/${jobId}`),
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
