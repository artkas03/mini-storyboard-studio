import { createModelCheck } from "./breakdown/checkModel.ts";
import { createGeminiClient } from "./breakdown/gemini.ts";
import { loadConfig } from "./config.ts";
import { openDb } from "./db/open.ts";
import { createFileImageStore } from "./images/store.ts";
import { PortInUseError, type RunningServer, startServer } from "./start.ts";

const { port, dbFile, imagesDir, geminiApiKey } = loadConfig();

function exitOnStartError(error: unknown): never {
  if (!(error instanceof PortInUseError)) throw error;

  console.error(
    `${error.message}: the app is probably already running. Use that one, or stop it and start again.`,
  );
  process.exit(1);
}

const { app, close }: RunningServer = await startServer({
  port,
  openDatabase: () => openDb(dbFile),
  llm: createGeminiClient(geminiApiKey),
  llmConfigured: geminiApiKey !== null,
  checkModel: createModelCheck(geminiApiKey),
  images: createFileImageStore({ dir: imagesDir }),
}).catch(exitOnStartError);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void close().then(() => process.exit(0));
  });
}

if (!geminiApiKey) {
  app.log.warn(
    "GEMINI_API_KEY is not set: add it to .env (https://aistudio.google.com/apikey) and restart the app.",
  );
}
