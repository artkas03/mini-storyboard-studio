import type { CreateModel, Model, UpdateModel } from "@storyboard/shared";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { createModel, deleteModel, errorMessage, isNotFound, updateModel } from "../api.ts";
import { showToast } from "../lib/toast.tsx";
import { TEXTS } from "../texts.ts";
import { modelsQuery, settingsQuery } from "./queries.ts";

// The server sends no events about models, so after a refusal the list is read again.

export type ModelChange =
  | { id: null; fields: CreateModel }
  | { id: string; fields: UpdateModel };

export function useSaveModel() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (change: ModelChange) =>
      change.id === null ? createModel(change.fields) : updateModel(change.id, change.fields),
    onSuccess: (saved) => changeModels(client, (models) => withModel(models, saved)),
    onError: (error, { id }) => {
      if (id !== null && isNotFound(error)) {
        showToast({ kind: "error", text: errorMessage(error), about: id });
      }
      void client.invalidateQueries({ queryKey: modelsQuery.queryKey });
    },
  });
}

function withModel(models: Model[], saved: Model): Model[] {
  return models.some(({ id }) => id === saved.id)
    ? models.map((model) => (model.id === saved.id ? saved : model))
    : [...models, saved];
}

export function useDeleteModel() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: Model) => {
      try {
        await deleteModel(id);
      } catch (error) {
        // Already deleted, for example in another tab.
        if (!isNotFound(error)) throw error;
      }
    },
    onSuccess: async (_, { id, title }) => {
      await changeModels(client, (models) => models.filter((model) => model.id !== id));
      showToast({ kind: "success", text: TEXTS.models.deleted(title), about: id });
    },
    onError: (error, { id }) => {
      showToast({ kind: "error", text: errorMessage(error), about: id });
      // Another tab may have chosen this model.
      void client.invalidateQueries({ queryKey: modelsQuery.queryKey });
      void client.invalidateQueries({ queryKey: settingsQuery.queryKey });
    },
  });
}

async function changeModels(
  client: QueryClient,
  change: (models: Model[]) => Model[],
): Promise<void> {
  // An answer that is still on its way may hold the old list.
  await client.cancelQueries({ queryKey: modelsQuery.queryKey });
  client.setQueryData(modelsQuery.queryKey, (models) => models && change(models));
}
