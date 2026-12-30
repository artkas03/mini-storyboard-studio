import {
  approvalListSchema,
  type ApproveAllResult,
  approveTakeSchema,
  moveTakeSchema,
  type Queue,
  type RunAllResult,
  type ShotView,
  type UndoApprovalsResult,
} from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/open.ts";
import { conflict, HttpError, notFound, parseBody } from "../errors.ts";
import type { Changes } from "../events/changes.ts";
import type { GenerationQueue } from "../generation/queue.ts";
import { moveTake } from "../generation/move.ts";
import { queueScene, queueShot } from "../generation/start.ts";
import { getScene } from "../repositories/scenes.ts";
import { listQueue } from "../repositories/takes.ts";
import { approveAll, approveTake, undoApprovals, withdrawApproval } from "../shots/approval.ts";
import { requireShotView } from "./shots.ts";

type IdParams = { Params: { id: string } };

const startErrors = {
  not_found: () => notFound("Шот не знайдено"),
  has_issues: () => conflict("Шот має помилки. Виправте їх і запустіть генерацію ще раз."),
  active_take: () => conflict("Для цього шоту генерація вже триває. Дочекайтеся результату."),
};

const approvalErrors = {
  shot_not_found: () => notFound("Шот не знайдено"),
  take_not_found: () => notFound("Дубль не знайдено"),
  unfinished: () => conflict("Цей дубль не має готового зображення. Виберіть інший."),
  stale: () => conflict("Дубль застарів: шот змінили після запуску. Згенеруйте новий дубль."),
};

export function takeRoutes(
  app: FastifyInstance,
  db: Db,
  queue: GenerationQueue,
  changes: Changes,
): void {
  app.post<IdParams>("/api/shots/:id/takes", async (request, reply): Promise<ShotView> => {
    const { id } = request.params;

    const refusal = queueShot(db, id);
    if (refusal) throw startErrors[refusal]();
    announceTakes(queue, changes, [id]);

    reply.code(202);
    return requireShotView(db, id);
  });

  app.post<IdParams>("/api/scenes/:id/takes", async (request, reply): Promise<RunAllResult> => {
    const { id } = request.params;
    if (!getScene(db, id)) throw notFound("Сцену не знайдено");

    const shotIds = queueScene(db, id);
    if (shotIds.length > 0) announceTakes(queue, changes, shotIds);

    reply.code(202);
    return { shotIds };
  });

  app.put<IdParams>("/api/shots/:id/approval", async (request): Promise<ShotView> => {
    const { id } = request.params;
    const { takeId } = parseBody(approveTakeSchema, request.body);

    const refusal = approveTake(db, id, takeId);
    if (refusal) throw approvalErrors[refusal]();
    changes.shotUpdated(id);

    return requireShotView(db, id);
  });

  app.delete<IdParams>("/api/shots/:id/approval", async (request): Promise<ShotView> => {
    const { id } = request.params;
    if (withdrawApproval(db, id)) changes.shotUpdated(id);

    return requireShotView(db, id);
  });

  app.post<IdParams>("/api/scenes/:id/approvals", async (request): Promise<ApproveAllResult> => {
    const { id } = request.params;
    const { approvals } = parseBody(approvalListSchema, request.body);
    if (!getScene(db, id)) throw notFound("Сцену не знайдено");

    const result = approveAll(db, id, approvals);
    for (const { shotId } of result.approved) changes.shotUpdated(shotId);

    return result;
  });

  app.post<IdParams>(
    "/api/scenes/:id/approvals/undo",
    async (request): Promise<UndoApprovalsResult> => {
      const { id } = request.params;
      const { approvals } = parseBody(approvalListSchema, request.body);
      if (!getScene(db, id)) throw notFound("Сцену не знайдено");

      const shotIds = undoApprovals(db, id, approvals);
      for (const shotId of shotIds) changes.shotUpdated(shotId);

      return { shotIds };
    },
  );

  app.post<IdParams>("/api/takes/:id/move", async (request): Promise<Queue> => {
    const { id } = request.params;
    const { afterTakeId } = parseBody(moveTakeSchema, request.body);
    if (afterTakeId === id) throw moveAfterItself();

    const result = moveTake(db, id, afterTakeId);
    if (result === "not_found") throw notFound("Дубль не знайдено");
    if (result === "not_waiting") {
      throw conflict("Цей дубль уже не чекає в черзі, тому його не переміщено.");
    }
    if (result === "moved") changes.queueUpdated();

    return { items: listQueue(db) };
  });

  app.get("/api/queue", async (): Promise<Queue> => ({ items: listQueue(db) }));
}

function moveAfterItself(): HttpError {
  return new HttpError(400, {
    code: "validation_error",
    message: "Перевірте введені дані",
    fields: { afterTakeId: "Дубль не можна поставити після нього самого" },
  });
}

function announceTakes(queue: GenerationQueue, changes: Changes, shotIds: string[]): void {
  for (const shotId of shotIds) changes.shotUpdated(shotId);
  queue.takesAdded();
}
