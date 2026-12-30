import { createSceneSchema, type SceneDetail } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import type { BreakdownService } from "../breakdown/service.ts";
import type { Db } from "../db/open.ts";
import { conflict, notFound, parseBody } from "../errors.ts";
import { createScene, getScene } from "../repositories/scenes.ts";
import { readShotViews } from "../shots/views.ts";

type SceneParams = { Params: { id: string } };

export function sceneRoutes(app: FastifyInstance, db: Db, breakdown: BreakdownService): void {
  app.post("/api/scenes", async (request, reply): Promise<SceneDetail> => {
    const { sourceText } = parseBody(createSceneSchema, request.body);

    const id = createScene(db, sourceText);
    breakdown.start(id);

    reply.code(202);
    return readDetail(db, id);
  });

  app.get<SceneParams>("/api/scenes/:id", async (request) => readDetail(db, request.params.id));

  app.post<SceneParams>("/api/scenes/:id/breakdown", async (request, reply) => {
    const { id } = request.params;
    if (!getScene(db, id)) throw notFound("Сцену не знайдено");
    if (!breakdown.start(id)) throw conflict("Сцену вже розбито або розбиття ще триває");

    reply.code(202);
    return readDetail(db, id);
  });
}

function readDetail(db: Db, id: string): SceneDetail {
  const scene = getScene(db, id);
  if (!scene) throw notFound("Сцену не знайдено");

  return { scene, shots: readShotViews(db, id) };
}
