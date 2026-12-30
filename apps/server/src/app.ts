import Fastify, { type FastifyInstance } from "fastify";
import { type CheckModel, createModelCheck } from "./breakdown/checkModel.ts";
import type { LlmClient } from "./breakdown/llm.ts";
import { BreakdownService } from "./breakdown/service.ts";
import type { Db } from "./db/open.ts";
import { registerErrorHandlers, sendError } from "./errors.ts";
import { EventBus } from "./events/bus.ts";
import { Changes } from "./events/changes.ts";
import { createSimulatedGenerator, type ImageGenerator } from "./generation/generator.ts";
import { GenerationQueue } from "./generation/queue.ts";
import type { ImageStore } from "./images/store.ts";
import { characterRoutes } from "./routes/characters.ts";
import { eventRoutes } from "./routes/events.ts";
import { healthRoutes } from "./routes/health.ts";
import { imageRoutes } from "./routes/images.ts";
import { modelRoutes } from "./routes/models.ts";
import { sceneRoutes } from "./routes/scenes.ts";
import { sceneListRoutes } from "./routes/sceneList.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { shotRoutes } from "./routes/shots.ts";
import { takeRoutes } from "./routes/takes.ts";

export interface AppDeps {
  db: Db;
  llm: LlmClient;
  llmConfigured: boolean;
  /** Without it no model can be added, as without a key. */
  checkModel?: CheckModel;
  imageGenerator?: ImageGenerator;
  images: ImageStore;
  logLevel?: "info" | "silent";
}

/**
 * Builds the app without opening a port, so tests can use app.inject. The caller owns `db`
 * and must already hold the port: recovery here resets work of any other running process.
 */
export function buildApp({
  db,
  llm,
  llmConfigured,
  checkModel = createModelCheck(null),
  imageGenerator = createSimulatedGenerator(),
  images,
  logLevel = "info",
}: AppDeps): FastifyInstance {
  const app = Fastify({ logger: { level: logLevel }, frameworkErrors: sendError });

  const bus = new EventBus(app.log);
  const changes = new Changes(db, bus);

  const breakdown = new BreakdownService(db, llm, app.log, (sceneId) =>
    changes.sceneUpdated(sceneId),
  );
  breakdown.recover();
  app.addHook("onClose", () => breakdown.stop());

  const queue = new GenerationQueue(db, imageGenerator, images, changes, app.log);
  queue.recover();
  app.addHook("onClose", () => queue.stop());

  registerErrorHandlers(app);
  healthRoutes(app, llmConfigured);
  settingsRoutes(app, db);
  modelRoutes(app, db, checkModel);
  characterRoutes(app, db, changes);
  sceneRoutes(app, db, breakdown);
  sceneListRoutes(app, { db, breakdown, queue, images, changes, log: app.log });
  shotRoutes(app, db, changes);
  takeRoutes(app, db, queue, changes);
  imageRoutes(app, db, images);
  eventRoutes(app, bus);

  return app;
}
