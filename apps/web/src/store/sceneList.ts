import type { Scene, SceneList, SceneListItem, SceneProgress } from "@storyboard/shared";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { fetchSceneList } from "../api.ts";

export type ListChange =
  | { type: "put"; scene: Scene; progress: SceneProgress; archivedCount: number }
  | { type: "progress"; sceneId: string; progress: SceneProgress }
  | { type: "remove"; sceneId: string; archivedCount: number };

type Position = Pick<SceneListItem, "createdAt" | "id">;

/** The order of the server: newest first, compared as strings. */
export function comparePositions(a: Position, b: Position): number {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

export function insertScene(scenes: readonly SceneListItem[], scene: SceneListItem) {
  return [...scenes.filter(({ id }) => id !== scene.id), scene].sort(comparePositions);
}

export function applyChange(list: SceneList, change: ListChange, archived: boolean): SceneList {
  switch (change.type) {
    case "progress": {
      const { sceneId, progress } = change;
      const scenes = list.scenes.map((s) => (s.id === sceneId ? { ...s, progress } : s));
      return { ...list, scenes };
    }

    case "remove":
      return { ...withoutScene(list, change.sceneId), archivedCount: change.archivedCount };

    case "put": {
      const { sourceText: _, ...scene } = change.scene;
      const next = { ...withoutScene(list, scene.id), archivedCount: change.archivedCount };
      if ((scene.archivedAt !== null) !== archived || !isLoadedPart(list, scene)) return next;

      return { ...next, scenes: insertScene(next.scenes, { ...scene, progress: change.progress }) };
    }
  }
}

export const withoutScene = (list: SceneList, sceneId: string): SceneList => ({
  ...list,
  scenes: list.scenes.filter(({ id }) => id !== sceneId),
});

/** An older scene comes with its own page. */
function isLoadedPart({ scenes, nextCursor }: SceneList, scene: Position): boolean {
  const last = scenes.at(-1);
  return nextCursor === null || (last !== undefined && comparePositions(scene, last) <= 0);
}

/** An event may have added a scene of the page before the page itself. */
export function appendPage(list: SceneList, page: SceneList): SceneList {
  const last = list.scenes.at(-1);
  const pageLast = page.scenes.at(-1);
  const isFurther = !last || !pageLast || comparePositions(pageLast, last) > 0;

  return {
    scenes: page.scenes.reduce(insertScene, list.scenes),
    nextCursor: isFurther ? page.nextCursor : list.nextCursor,
    archivedCount: page.archivedCount,
  };
}

export const sceneListKey = ["sceneList"];
const listKey = (archived: boolean) => [...sceneListKey, archived];

export const sceneListQuery = (archived: boolean) =>
  queryOptions({
    queryKey: listKey(archived),
    queryFn: ({ client, signal }) => {
      const getLoaded = () => client.getQueryData<SceneList>(listKey(archived));
      return withMissedChanges(archived, () => readLoadedPart(archived, getLoaded, signal));
    },
  });

/** From the first page to where the list has been read before, so that it keeps its length. */
async function readLoadedPart(
  archived: boolean,
  getLoaded: () => SceneList | undefined,
  signal: AbortSignal,
): Promise<SceneList> {
  let list = await fetchSceneList({ archived, cursor: null }, signal);

  while (list.nextCursor !== null) {
    const last = list.scenes.at(-1);
    const loadedLast = getLoaded()?.scenes.at(-1);
    if (!last || !loadedLast || comparePositions(last, loadedLast) >= 0) break;

    list = appendPage(list, await fetchSceneList({ archived, cursor: list.nextCursor }, signal));
  }

  return list;
}

export async function loadNextPage(client: QueryClient, archived: boolean): Promise<void> {
  const { queryKey } = sceneListQuery(archived);
  const cursor = client.getQueryData(queryKey)?.nextCursor;
  if (!cursor) return;

  const page = await withMissedChanges(archived, () => fetchSceneList({ archived, cursor }));
  client.setQueryData(queryKey, (list) => list && appendPage(list, page));
}

/** Changes that came during each read: its answer may be older than they are. */
const reads = new Set<ListChange[]>();

async function withMissedChanges(archived: boolean, read: () => Promise<SceneList>) {
  const missed: ListChange[] = [];
  reads.add(missed);

  try {
    const list = await read();
    return missed.reduce((current, change) => applyChange(current, change, archived), list);
  } finally {
    reads.delete(missed);
  }
}

export function changeLists(client: QueryClient, change: ListChange): void {
  for (const missed of reads) missed.push(change);

  for (const archived of [false, true]) {
    client.setQueryData(
      sceneListQuery(archived).queryKey,
      (list) => list && applyChange(list, change, archived),
    );
  }
}
