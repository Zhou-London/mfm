"use client";

import useSWR from "swr";
import { fetcher, keys } from "@/lib/api";
import type { ContentDTO, MapDetail, MapSummary } from "@/lib/contracts";

export function useMaps() {
  return useSWR<MapSummary[]>(keys.maps, fetcher, {
    refreshInterval: (data) => (data?.some((m) => m.status === "generating") ? 4000 : 0),
  });
}

export function useMap(mapId: string | null) {
  return useSWR<MapDetail>(mapId ? keys.map(mapId) : null, fetcher, {
    refreshInterval: (data) => (data?.status === "generating" ? 5000 : 0),
  });
}

export function useContents(mapId: string, nodeId: string | null) {
  return useSWR<ContentDTO[]>(nodeId ? keys.contents(mapId, nodeId) : null, fetcher);
}
