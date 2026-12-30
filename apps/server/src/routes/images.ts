import type { FastifyInstance } from "fastify";
import type { Db } from "../db/open.ts";
import { notFound } from "../errors.ts";
import type { ImageStore } from "../images/store.ts";
import { isTakeDone } from "../repositories/takes.ts";

export function imageRoutes(app: FastifyInstance, db: Db, images: ImageStore): void {
  app.get<{ Params: { id: string } }>("/api/takes/:id/image", async (request, reply) => {
    const { id } = request.params;
    const image = isTakeDone(db, id) ? await images.read(id) : null;
    if (!image) throw notFound("Зображення не знайдено");

    return reply
      .type(image.contentType)
      .header("cache-control", "private, max-age=31536000, immutable")
      .header("x-content-type-options", "nosniff")
      .send(image.bytes);
  });
}
