import type { SceneDetail, ShotView } from "@storyboard/shared";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import {
  fetchCharacters,
  fetchHealth,
  fetchModels,
  fetchQueue,
  fetchScene,
  fetchSettings,
  isTemporary,
} from "../api.ts";
import { readLatest, revisionOf, touch } from "./revisions.ts";

const RETRIES = 3;
const MAX_RETRY_DELAY_MS = 4000;

/** Nothing goes stale by itself: events bring changes, and every reconnect reads all again. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // The server is local: it answers even when the browser believes it is offline.
        networkMode: "always",
        retry: (failures, error) => isTemporary(error) && failures < RETRIES,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS),
      },
      mutations: { networkMode: "always" },
    },
  });
}

export const QUEUE = "queue";
export const CHARACTERS = "characters";
export const sceneKey = (id: string) => `scene:${id}`;
const shotKey = (id: string) => `shot:${id}`;

export const healthQuery = queryOptions({
  queryKey: ["health"],
  queryFn: ({ signal }) => fetchHealth(signal),
});

export const charactersQuery = queryOptions({
  queryKey: ["characters"],
  queryFn: ({ signal }) => readLatest(CHARACTERS, () => fetchCharacters(signal)),
});

export const settingsQuery = queryOptions({
  queryKey: ["settings"],
  queryFn: ({ signal }) => fetchSettings(signal),
});

export const modelsQuery = queryOptions({
  queryKey: ["models"],
  queryFn: ({ signal }) => fetchModels(signal),
});

export const queueQuery = queryOptions({
  queryKey: ["queue"],
  queryFn: ({ signal }) => readLatest(QUEUE, () => fetchQueue(signal)),
});

/** Every opened scene. */
export const scenesKey = ["scene"];

export const sceneQuery = (id: string) =>
  queryOptions({
    queryKey: [...scenesKey, id],
    queryFn: ({ signal }) => readLatest(sceneKey(id), () => fetchScene(id, signal)),
  });

export function putShot(client: QueryClient, shot: ShotView): void {
  touch(sceneKey(shot.sceneId));
  touch(shotKey(shot.id));

  const { queryKey } = sceneQuery(shot.sceneId);
  const cached = client.getQueryData(queryKey);
  if (!cached) return;

  if (!cached.shots.some(({ id }) => id === shot.id)) {
    void client.invalidateQueries({ queryKey });
    return;
  }

  client.setQueryData(queryKey, replaceShot(cached, shot));
}

/** Drops the answer if an event about the shot came first: the event is at least as new. */
export async function putAnswer(
  client: QueryClient,
  shotId: string,
  request: () => Promise<ShotView>,
): Promise<ShotView> {
  const before = revisionOf(shotKey(shotId));
  const shot = await request();

  if (revisionOf(shotKey(shotId)) === before) putShot(client, shot);
  return shot;
}

function replaceShot(detail: SceneDetail, shot: ShotView): SceneDetail {
  return { ...detail, shots: detail.shots.map((s) => (s.id === shot.id ? shot : s)) };
}
