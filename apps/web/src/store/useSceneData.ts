import type { UpdateShot } from "@storyboard/shared";
import {
  hashKey,
  type Mutation,
  type QueryClient,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  approveTake,
  createScene,
  errorMessage,
  generateAll,
  generateTake,
  removeApproval,
  retryBreakdown,
  updateShot,
} from "../api.ts";
import { navigate, scenePath } from "../lib/route.ts";
import { showToast } from "../lib/toast.tsx";
import { putAnswer, queueQuery, sceneQuery } from "./queries.ts";
import { type ShotAction, withPending } from "./shotActions.ts";

const actionKey = (sceneId: string) => ["shotAction", sceneId];

/** The scene as the server knows it, plus the actions still on their way. */
export function useSceneDetail(sceneId: string) {
  const query = useQuery(sceneQuery(sceneId));
  const pending = useMutationState<ShotAction>({
    filters: { mutationKey: actionKey(sceneId), status: "pending" },
    select: (mutation) => mutation.state.variables as ShotAction,
  });

  const data = useMemo(
    () => (query.data ? withPending(query.data, pending) : undefined),
    [query.data, pending],
  );

  return { ...query, data };
}

/** `scope` keeps the order of actions on one shot, such as approving and changing one's mind. */
export function useShotAction(sceneId: string, scope: string) {
  const client = useQueryClient();

  const mutation = useMutation({
    mutationKey: actionKey(sceneId),
    scope: { id: scope },
    mutationFn: (action: ShotAction) => perform(client, sceneId, action),
    onError: (error, { type }) => {
      // The other actions belong to a card, which shows the error itself.
      if (type === "generateAll") showToast({ kind: "error", text: errorMessage(error) });
      return reread(client, sceneId);
    },
  });

  // The last action in the scope, also when another button has started it.
  const filters = { mutationKey: actionKey(sceneId), predicate: isInScope(scope) };
  const error = useMutationState({ filters, select: ({ state }) => state.error }).at(-1) ?? null;

  return {
    error,
    /** A second click may come before the first one is drawn. */
    mutate: (action: ShotAction) => {
      if (!isUnderway(client, sceneId, scope, action)) mutation.mutate(action);
    },
    forgetError: useCallback(() => {
      const cache = client.getMutationCache();
      const failed = { mutationKey: actionKey(sceneId), predicate: isInScope(scope) };
      for (const old of cache.findAll({ ...failed, status: "error" })) cache.remove(old);
    }, [client, sceneId, scope]),
  };
}

const isInScope = (scope: string) => (mutation: Mutation) => mutation.options.scope?.id === scope;

/** Whether this very action is the last one still on its way. */
function isUnderway(client: QueryClient, sceneId: string, scope: string, action: ShotAction) {
  const pending = client.getMutationCache().findAll({
    mutationKey: actionKey(sceneId),
    status: "pending",
    predicate: isInScope(scope),
  });

  return hashKey([pending.at(-1)?.state.variables]) === hashKey([action]);
}

async function perform(client: QueryClient, sceneId: string, action: ShotAction): Promise<void> {
  switch (action.type) {
    case "generateAll":
      await generateAll(sceneId);
      await reread(client, sceneId);
      return;

    case "generate":
      await putAnswer(client, action.shotId, () => generateTake(action.shotId));
      void client.invalidateQueries({ queryKey: queueQuery.queryKey });
      return;

    case "approve":
      await putAnswer(client, action.shotId, () => approveTake(action.shotId, action.takeId));
      return;

    case "unapprove":
      await putAnswer(client, action.shotId, () => removeApproval(action.shotId));
  }
}

async function reread(client: QueryClient, sceneId: string): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: sceneQuery(sceneId).queryKey }),
    client.invalidateQueries({ queryKey: queueQuery.queryKey }),
  ]);
}

export function useEditShot(shotId: string) {
  const client = useQueryClient();

  return useMutation({
    scope: { id: shotId },
    mutationFn: (edit: UpdateShot) => putAnswer(client, shotId, () => updateShot(shotId, edit)),
  });
}

export function useCreateScene() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: createScene,
    onSuccess: (detail) => {
      const { queryKey } = sceneQuery(detail.scene.id);
      client.setQueryData(queryKey, detail);
      navigate(scenePath(detail.scene.id), { isSaved: true });

      // The breakdown may have failed at once, before this answer was written.
      void client.invalidateQueries({ queryKey });
    },
  });
}

export function useRetryBreakdown(sceneId: string) {
  const client = useQueryClient();

  return useMutation({
    mutationFn: () => retryBreakdown(sceneId),
    // Also after an error: the retry may have started in another tab, or its answer was lost.
    onSettled: () => client.invalidateQueries({ queryKey: sceneQuery(sceneId).queryKey }),
  });
}
