import { type Settings, settingsSchema } from "@storyboard/shared";
import type { Db } from "../db/open.ts";

export function getSettings(db: Db): Settings {
  const row = db.prepare("SELECT value FROM settings WHERE id = 1").get() as { value: string };
  return settingsSchema.parse(JSON.parse(row.value));
}

export function saveSettings(db: Db, settings: Settings): void {
  db.prepare("UPDATE settings SET value = ? WHERE id = 1").run(JSON.stringify(settings));
}
