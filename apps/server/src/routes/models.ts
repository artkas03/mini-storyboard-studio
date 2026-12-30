import { createModelSchema, type Model, updateModelSchema } from "@storyboard/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CheckModel } from "../breakdown/checkModel.ts";
import type { Db } from "../db/open.ts";
import { conflict, HttpError, invalidFields, notFound, parseBody } from "../errors.ts";
import { addModel, type NameRefusal, updateModel } from "../models/save.ts";
import { deleteModel, listModels } from "../repositories/models.ts";
import { getSettings } from "../repositories/settings.ts";

type IdParams = { Params: { id: string } };

export function modelRoutes(app: FastifyInstance, db: Db, checkModel: CheckModel): void {
  app.get("/api/models", async (): Promise<Model[]> => listModels(db));

  app.post("/api/models", async (request, reply): Promise<Model> => {
    const input = parseBody(createModelSchema, request.body);
    const signal = whenClosed(reply);

    const result = await addModel(db, checkModel, input, signal);
    if (result.status !== "saved") throw refused(result, request, signal);

    reply.code(201);
    return result.model;
  });

  app.patch<IdParams>("/api/models/:id", async (request, reply): Promise<Model> => {
    const edit = parseBody(updateModelSchema, request.body);
    const signal = whenClosed(reply);

    const result = await updateModel(db, checkModel, request.params.id, edit, signal);
    if (result.status === "not_found") throw notFound("Модель не знайдено");
    if (result.status !== "saved") throw refused(result, request, signal);

    return result.model;
  });

  app.delete<IdParams>("/api/models/:id", async (request, reply) => {
    const { id } = request.params;
    const { llmModelId, reserveLlmModelId } = getSettings(db);
    if (id === llmModelId) {
      throw conflict("Цю модель вибрано в налаштуваннях. Спочатку виберіть і збережіть іншу.");
    }
    if (id === reserveLlmModelId) {
      throw conflict(
        "Цю модель вибрано запасною. Спочатку виберіть іншу запасну або вимкніть її і збережіть.",
      );
    }
    if (!deleteModel(db, id)) throw notFound("Модель не знайдено");

    return reply.code(204).send();
  });
}

/** Aborted when the page is closed or the server stops, so that no check outlives them. */
function whenClosed(reply: FastifyReply): AbortSignal {
  const closed = new AbortController();
  reply.raw.once("close", () => closed.abort());

  return closed.signal;
}

function refused(
  refusal: NameRefusal,
  request: FastifyRequest,
  signal: AbortSignal,
): HttpError {
  if (refusal.status === "name_taken") return nameTaken();
  if (refusal.status === "unusable") return invalidFields({ name: refusal.error.message });

  if (!signal.aborted) request.log.warn({ err: refusal.error }, "A model was not checked");
  return new HttpError(503, { code: "model_not_checked", message: refusal.error.message });
}

function nameTaken(): HttpError {
  const message = "Модель з такою назвою вже є";
  return new HttpError(409, { code: "conflict", message, fields: { name: message } });
}
