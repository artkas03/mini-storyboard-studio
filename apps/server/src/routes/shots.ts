import { type ShotView, updateShotSchema } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/open.ts";
import { HttpError, notFound, parseBody } from "../errors.ts";
import type { Changes } from "../events/changes.ts";
import { editShot } from "../shots/edit.ts";
import { readShotView } from "../shots/views.ts";

type IdParams = { Params: { id: string } };

export function shotRoutes(app: FastifyInstance, db: Db, changes: Changes): void {
  app.patch<IdParams>("/api/shots/:id", async (request): Promise<ShotView> => {
    const { id } = request.params;
    const edit = parseBody(updateShotSchema, request.body);

    const result = editShot(db, id, edit);
    if (result.status === "not_found") throw notFound("Шот не знайдено");
    if (result.status === "invalid") {
      throw new HttpError(400, {
        code: "validation_error",
        message: "Перевірте введені дані",
        fields: result.fields,
      });
    }

    if (result.status === "saved") changes.shotUpdated(id);
    return requireShotView(db, id);
  });
}

export function requireShotView(db: Db, id: string): ShotView {
  const shot = readShotView(db, id);
  if (!shot) throw notFound("Шот не знайдено");

  return shot;
}
