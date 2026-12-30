import { useMutation, useQueryClient } from "@tanstack/react-query";
import { fieldErrors, saveSettings } from "../api.ts";
import { modelsQuery, scenesKey, settingsQuery } from "./queries.ts";

export function useSaveSettings() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: saveSettings,
    onSuccess: async (saved) => {
      // An answer that is still on its way may hold the old settings.
      await client.cancelQueries({ queryKey: settingsQuery.queryKey });
      client.setQueryData(settingsQuery.queryKey, saved);

      // The server checks shots against the settings when it reads them, and sends no event.
      void client.invalidateQueries({ queryKey: scenesKey });
    },
    onError: (error) => {
      // A chosen model is gone, for example deleted in another tab.
      const gone = fieldErrors(error, ["llmModelId", "reserveLlmModelId"]);
      if (Object.keys(gone).length === 0) return;
      void client.invalidateQueries({ queryKey: modelsQuery.queryKey });
    },
  });
}
