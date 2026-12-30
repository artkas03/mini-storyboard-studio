import type { SceneList, SceneListItem } from "@storyboard/shared";
import {
  type QueryClient,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { deleteScene, errorMessage, isNotFound, setArchived } from "../api.ts";
import { currentRoute, navigate, newScenePath } from "../lib/route.ts";
import { showToast } from "../lib/toast.tsx";
import { sceneQuery } from "./queries.ts";
import { loadNextPage, sceneListKey, sceneListQuery, withoutScene } from "./sceneList.ts";

export interface SceneAction {
  type: "archive" | "restore";
  scene: SceneListItem;
}

const actionKey = ["sceneAction"];

/** The list as the server knows it, without the scenes that are just being moved to the other one. */
export function useSceneList(archived: boolean) {
  const client = useQueryClient();
  const query = useQuery(sceneListQuery(archived));
  const nextPage = useMutation({ mutationFn: () => loadNextPage(client, archived) });

  const pending = useMutationState<SceneAction>({
    filters: { mutationKey: actionKey, status: "pending" },
    select: (mutation) => mutation.state.variables as SceneAction,
  });
  const list = useMemo(
    () =>
      query.data &&
      pending.reduce((current, action) => withPending(current, action, archived), query.data),
    [query.data, pending, archived],
  );

  return { list, query, nextPage };
}

/** The other list gets the scene from the server: nobody is looking at it now. */
function withPending(list: SceneList, { type, scene }: SceneAction, archived: boolean): SceneList {
  const isLeaving = (type === "restore") === archived;
  if (!isLeaving || !list.scenes.some(({ id }) => id === scene.id)) return list;

  const archivedCount = list.archivedCount + (type === "archive" ? 1 : -1);
  return { ...withoutScene(list, scene.id), archivedCount };
}

export function useSceneAction() {
  const client = useQueryClient();

  return useMutation({
    mutationKey: actionKey,
    // "Restore" may be pressed before the archiving has ended.
    scope: { id: "sceneAction" },
    mutationFn: ({ type, scene }: SceneAction) => setArchived(scene.id, type === "archive"),
    onSuccess: () => client.invalidateQueries({ queryKey: sceneListKey }),
    onError: (error, { scene }) => {
      showToast({ kind: "error", text: errorMessage(error), about: scene.id });
      void client.invalidateQueries({ queryKey: sceneListKey });
    },
  });
}

export function useDeleteScene() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (sceneId: string) => {
      try {
        await deleteScene(sceneId);
      } catch (error) {
        // Already deleted, for example in another tab.
        if (!isNotFound(error)) throw error;
      }
    },
    onSuccess: (_, sceneId) => {
      forgetScene(client, sceneId);
      void client.invalidateQueries({ queryKey: sceneListKey });
    },
  });
}

/** Closes a deleted scene and takes it out of the lists. */
export function forgetScene(client: QueryClient, sceneId: string): void {
  client.setQueriesData<SceneList>(
    { queryKey: sceneListKey },
    (list) => list && withoutScene(list, sceneId),
  );

  const route = currentRoute();
  if (route.page === "scene" && route.sceneId === sceneId) {
    navigate(newScenePath, { replace: true });
  }

  client.removeQueries({ queryKey: sceneQuery(sceneId).queryKey });
}
