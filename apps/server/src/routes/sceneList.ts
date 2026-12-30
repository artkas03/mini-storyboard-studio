import { type Scene, type SceneList, updateSceneSchema } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notFound, parseBody } from "../errors.ts";
import { getScene, setArchived } from "../repositories/scenes.ts";
import { removeScene, type SceneRemovalDeps } from "../scenes/delete.ts";
import { parseCursor, readSceneList } from "../scenes/list.ts";

type IdParams = { Params: { id: string } };

const BAD_ADDRESS = "Некоректна адреса списку сцен. Оновіть сторінку.";

const listQuerySchema = z.object({
  archived: z.enum(["true", "false"], BAD_ADDRESS).default("false"),
  cursor: z
    .string(BAD_ADDRESS)
    .transform(parseCursor)
    .refine((position) => position !== null, BAD_ADDRESS)
    .optional(),
});

export function sceneListRoutes(app: FastifyInstance, deps: SceneRemovalDeps): void {
  const { db, changes } = deps;

  app.get("/api/scenes", async (request): Promise<SceneList> => {
    const { archived, cursor } = parseBody(listQuerySchema, request.query);

    return readSceneList(db, archived === "true", cursor ?? null);
  });

  app.patch<IdParams>("/api/scenes/:id", async (request): Promise<Scene> => {
    const { id } = request.params;
    const { archived } = parseBody(updateSceneSchema, request.body);

    if (setArchived(db, id, archived)) changes.sceneUpdated(id);

    const scene = getScene(db, id);
    if (!scene) throw notFound("Сцену не знайдено");
    return scene;
  });

  app.delete<IdParams>("/api/scenes/:id", async (request, reply) => {
    if (!(await removeScene(deps, request.params.id))) throw notFound("Сцену не знайдено");

    return reply.code(204).send();
  });
}
