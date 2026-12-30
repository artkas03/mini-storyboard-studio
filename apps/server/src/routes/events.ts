import type { ServerResponse } from "node:http";
import type { ServerEvent } from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../events/bus.ts";

const PING_INTERVAL_MS = 15_000;

export function eventRoutes(app: FastifyInstance, bus: EventBus): void {
  const streams = new Map<ServerResponse, () => void>();

  app.get("/api/events", (_request, reply) => {
    reply.hijack();

    const stream = reply.raw;
    openStream(stream);

    const unsubscribe = bus.subscribe((event) => stream.write(formatEvent(event)));
    const ping = setInterval(() => stream.write(": ping\n\n"), PING_INTERVAL_MS);

    const stopSending = () => {
      clearInterval(ping);
      unsubscribe();
      streams.delete(stream);
    };
    streams.set(stream, stopSending);
    stream.on("close", stopSending);
  });

  // An open stream never ends by itself and would keep the server from closing.
  app.addHook("preClose", async () => {
    for (const [stream, stopSending] of streams) {
      // Writing after the end is an uncaught error, and jobs may still report changes.
      stopSending();
      stream.end();
    }
  });
}

function openStream(stream: ServerResponse): void {
  stream.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "close",
  });
  stream.write(": connected\n\n");
}

function formatEvent({ type, data }: ServerEvent): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}
