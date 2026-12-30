import { randomUUID } from "node:crypto";
import { type SceneProgress, type Shot, shotSchema } from "@storyboard/shared";
import type { CheckedShot } from "../breakdown/answer.ts";
import type { Db } from "../db/open.ts";

interface ShotRow {
  id: string;
  scene_id: string;
  n: number;
  duration: number;
  characters: string;
  action: string;
  line: string | null;
  location: string;
  time_of_day: string;
  outfits: string;
  version: number;
  breakdown_issues: string;
  approved_take_id: string | null;
}

export type EditableShot = Pick<
  Shot,
  "id" | "action" | "line" | "duration" | "characters" | "outfits" | "breakdownIssues"
>;

export function listShots(db: Db, sceneId: string): Shot[] {
  const rows = db
    .prepare("SELECT * FROM shots WHERE scene_id = ? ORDER BY n")
    .all(sceneId) as ShotRow[];

  return rows.map((row) =>
    shotSchema.parse({
      id: row.id,
      sceneId: row.scene_id,
      n: row.n,
      duration: row.duration,
      characters: JSON.parse(row.characters),
      action: row.action,
      line: row.line === null ? null : JSON.parse(row.line),
      location: row.location,
      timeOfDay: row.time_of_day,
      outfits: JSON.parse(row.outfits),
      version: row.version,
      breakdownIssues: JSON.parse(row.breakdown_issues),
      approvedTakeId: row.approved_take_id,
    }),
  );
}

export function insertShots(db: Db, sceneId: string, shots: readonly CheckedShot[]): void {
  const insert = db.prepare(
    `INSERT INTO shots
       (id, scene_id, n, duration, characters, action, line, location, time_of_day, outfits, breakdown_issues)
     VALUES
       (@id, @sceneId, @n, @duration, @characters, @action, @line, @location, @timeOfDay, @outfits, @issues)`,
  );

  shots.forEach(({ draft, textIssues }, index) => {
    insert.run({
      id: randomUUID(),
      sceneId,
      n: index + 1,
      duration: draft.duration,
      characters: JSON.stringify(draft.characters),
      action: draft.action,
      line: draft.line && JSON.stringify(draft.line),
      location: draft.location,
      timeOfDay: draft.timeOfDay,
      outfits: JSON.stringify(draft.outfits),
      issues: JSON.stringify(textIssues),
    });
  });
}

export function findSceneId(db: Db, shotId: string): string | null {
  const row = db.prepare("SELECT scene_id AS sceneId FROM shots WHERE id = ?").get(shotId) as
    | { sceneId: string }
    | undefined;

  return row?.sceneId ?? null;
}

/** Saves only what the pictures do not show, so the version stays. */
export function saveUnseenEdit(
  db: Db,
  { id, duration, breakdownIssues }: Pick<Shot, "id" | "duration" | "breakdownIssues">,
): void {
  db.prepare("UPDATE shots SET duration = ?, breakdown_issues = ? WHERE id = ?").run(
    duration,
    JSON.stringify(breakdownIssues),
    id,
  );
}

/** The new version makes every finished take stale, so the approval goes with it. */
export function saveShotEdit(db: Db, shot: EditableShot): void {
  db.prepare(
    `UPDATE shots SET action = @action, line = @line, duration = @duration,
       characters = @characters, outfits = @outfits, breakdown_issues = @breakdownIssues,
       version = version + 1, approved_take_id = NULL
     WHERE id = @id`,
  ).run({
    id: shot.id,
    action: shot.action,
    line: shot.line && JSON.stringify(shot.line),
    duration: shot.duration,
    characters: JSON.stringify(shot.characters),
    outfits: JSON.stringify(shot.outfits),
    breakdownIssues: JSON.stringify(shot.breakdownIssues),
  });
}

/** Raises the version of every shot that shows the character and has no approval. Returns their ids. */
export function outdateUnapprovedShots(db: Db, characterId: string): string[] {
  return db
    .prepare(
      `UPDATE shots SET version = version + 1
       WHERE approved_take_id IS NULL
         AND EXISTS (SELECT 1 FROM json_each(shots.characters) WHERE value = ?)
       RETURNING id`,
    )
    .pluck()
    .all(characterId) as string[];
}

export function saveApproval(db: Db, shotId: string, takeId: string): void {
  db.prepare("UPDATE shots SET approved_take_id = ? WHERE id = ?").run(takeId, shotId);
}

/** Returns false when there was no approval to remove. */
export function removeApproval(db: Db, shotId: string): boolean {
  const { changes } = db
    .prepare(
      "UPDATE shots SET approved_take_id = NULL WHERE id = ? AND approved_take_id IS NOT NULL",
    )
    .run(shotId);

  return changes === 1;
}

export function getProgress(db: Db, sceneId: string): SceneProgress {
  return db
    .prepare(
      "SELECT COUNT(approved_take_id) AS approved, COUNT(*) AS total FROM shots WHERE scene_id = ?",
    )
    .get(sceneId) as SceneProgress;
}
