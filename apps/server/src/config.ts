import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KEY_PLACEHOLDER = "your_gemini_api_key_here";

export interface Config {
  port: number;
  dbFile: string;
  imagesDir: string;
  geminiApiKey: string | null;
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const apiKey = env.GEMINI_API_KEY?.trim();

  return {
    // Fixed: the proxy in apps/web/vite.config.ts points to this port.
    port: 3001,
    dbFile: path.join(rootDir, "data", "storyboard.db"),
    imagesDir: path.join(rootDir, "data", "images"),
    geminiApiKey: apiKey && apiKey !== KEY_PLACEHOLDER ? apiKey : null,
  };
}

export function loadConfig(): Config {
  const envFile = path.join(rootDir, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  return readConfig(process.env);
}
