import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { type AppDeps, buildApp } from "./app.ts";
import type { Db } from "./db/open.ts";

const HOST = "127.0.0.1";

export interface StartOptions extends Omit<AppDeps, "db"> {
  port: number;
  openDatabase: () => Db;
}

export interface RunningServer {
  app: FastifyInstance;
  close: () => Promise<void>;
}

export class PortInUseError extends Error {
  constructor(readonly port: number) {
    super(`Port ${port} is already in use`);
  }
}

/**
 * The port is the lock that keeps a second process away from the database: opening it
 * applies migrations, and building the app resets work the first process may still be doing.
 */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const { port, openDatabase, ...deps } = options;
  const server = createServer();

  const opening = listen(server, port).then(() => openApp(openDatabase, deps));

  // Requests can arrive as soon as the port is taken; they wait until recovery is over.
  server.on("request", (request, response) => {
    opening.then(
      ({ app }) => app.routing(request, response),
      () => response.destroy(),
    );
  });

  try {
    const { app, db } = await opening;
    app.log.info(`Server listening at http://${HOST}:${port}`);

    return { app, close: () => closeAll(server, app, db) };
  } catch (error) {
    if (server.listening) await stopListening(server);
    throw error;
  }
}

async function openApp(openDatabase: () => Db, deps: Omit<AppDeps, "db">) {
  const db = openDatabase();

  try {
    const app = buildApp({ ...deps, db });
    await app.ready();

    return { app, db };
  } catch (error) {
    db.close();
    throw error;
  }
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      reject(error.code === "EADDRINUSE" ? new PortInUseError(port) : error);
    };

    server.once("error", onError);
    server.listen({ host: HOST, port }, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

function stopListening(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function closeAll(server: Server, app: FastifyInstance, db: Db): Promise<void> {
  const stopped = stopListening(server);

  await app.close();
  // Browsers keep spare connections open, which would delay the exit by several seconds.
  server.closeAllConnections();
  await stopped;

  db.close();
}
