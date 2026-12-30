import type { Health } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";

export function healthRoutes(app: FastifyInstance, llmConfigured: boolean): void {
  app.get("/api/health", async (): Promise<Health> => ({
    status: "ok",
    llm: { configured: llmConfigured },
  }));
}
