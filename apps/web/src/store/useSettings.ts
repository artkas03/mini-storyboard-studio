import { useMutation, useQueryClient } from "@tanstack/react-query";
import { fieldErrors, saveSettings } from "../api.ts";
import { modelsQuery, scenesKey, settingsQuery } from "./queries.ts";

export function useSaveSettings() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: saveSettings,
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: settingsQuery.queryKey });
      client.setQueryData(settingsQuery.queryKey, saved);

      // The server checks shots against the settings when it reads them, and sends no event.
      void client.invalidateQueries({ queryKey: scenesKey });
    },
    onError: (error) => {
      const gone = fieldErrors(error, ["llmModelId", "reserveLlmModelId"]);
      if (Object.keys(gone).length === 0) return;
      void client.invalidateQueries({ queryKey: modelsQuery.queryKey });
    },
  });
}
