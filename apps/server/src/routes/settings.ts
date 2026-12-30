import { type Settings, settingsSchema } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/open.ts";
import { invalidFields, parseBody } from "../errors.ts";
import { modelExists } from "../repositories/models.ts";
import { getSettings, saveSettings } from "../repositories/settings.ts";

export function settingsRoutes(app: FastifyInstance, db: Db): void {
  app.get("/api/settings", async (): Promise<Settings> => getSettings(db));

  app.put("/api/settings", async (request): Promise<Settings> => {
    const settings = parseBody(settingsSchema, request.body);
    const missing = findMissingModels(db, settings);
    if (missing.length > 0) {
      const message = "Цієї моделі вже немає у списку. Виберіть іншу.";
      throw invalidFields(Object.fromEntries(missing.map((field) => [field, message])));
    }

    saveSettings(db, settings);
    return settings;
  });
}

/** The names of the fields that point to a model that is gone. */
function findMissingModels(db: Db, settings: Settings) {
  const fields = ["llmModelId", "reserveLlmModelId"] as const;

  return fields.filter((field) => {
    const id = settings[field];
    return id !== null && !modelExists(db, id);
  });
}
