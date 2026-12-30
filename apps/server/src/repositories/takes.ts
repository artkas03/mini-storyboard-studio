import { randomUUID } from "node:crypto";
import {
  type QueueItem,
  queueItemSchema,
  type Take,
  type TakeErrorCode,
  takeSchema,
} from "@storyboard/shared";
import { z } from "zod";
import type { Db } from "../db/open.ts";

export interface NewTake {
  shotId: string;
  shotVersion: number;
  prompt: string;
  seed: string;
}

export interface QueuedTake {
  id: string;
  shotId: string;
  sceneId: string;
  prompt: string;
  seed: string;
}

const TAKE_COLUMNS = `
  takes.id, shot_id AS shotId, shot_version AS shotVersion, status, prompt, seed,
  image_url AS imageUrl, error, error_code AS errorCode,
  takes.created_at AS createdAt, started_at AS startedAt, finished_at AS finishedAt`;

const now = () => new Date().toISOString();

/** Takes of all shots of a scene, oldest first. */
export function listTakes(db: Db, sceneId: string): Take[] {
  const rows = db
    .prepare(
      `SELECT ${TAKE_COLUMNS} FROM takes JOIN shots ON shots.id = takes.shot_id
       WHERE shots.scene_id = ? ORDER BY seq`,
    )
    .all(sceneId);

  return z.array(takeSchema).parse(rows);
}

export function listTakeIds(db: Db, sceneId: string): string[] {
  return db
    .prepare(
      `SELECT takes.id FROM takes JOIN shots ON shots.id = takes.shot_id WHERE shots.scene_id = ?`,
    )
    .pluck()
    .all(sceneId) as string[];
}

export function takeExists(db: Db, id: string): boolean {
  return db.prepare("SELECT 1 FROM takes WHERE id = ?").get(id) !== undefined;
}

export function isTakeDone(db: Db, id: string): boolean {
  return db.prepare("SELECT 1 FROM takes WHERE id = ? AND status = 'done'").get(id) !== undefined;
}

/** The new take is the last one in the queue. */
export function insertTake(db: Db, take: NewTake): void {
  db.prepare(
    `INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, created_at, queue_position)
     VALUES (@id, @shotId, @shotVersion, 'queued', @prompt, @seed, @createdAt,
       (SELECT COALESCE(MAX(queue_position), 0) + 1 FROM takes))`,
  ).run({ ...take, id: randomUUID(), createdAt: now() });
}

/** Moves the waiting take of a shot, if there is one, to the current version of the shot. */
export function refreshQueuedTake(db: Db, shotId: string, prompt: string): void {
  db.prepare(
    `UPDATE takes SET prompt = ?, shot_version = (SELECT version FROM shots WHERE id = shot_id)
     WHERE shot_id = ? AND status = 'queued'`,
  ).run(prompt, shotId);
}

/** Shots that show the character and have a take that has not started yet. */
export function listWaitingShotIds(db: Db, characterId: string): string[] {
  return db
    .prepare(
      `SELECT shots.id FROM shots JOIN takes ON takes.shot_id = shots.id
       WHERE status = 'queued'
         AND EXISTS (SELECT 1 FROM json_each(shots.characters) WHERE value = ?)`,
    )
    .pluck()
    .all(characterId) as string[];
}

export function setTakeVersion(db: Db, id: string, shotVersion: number): void {
  db.prepare("UPDATE takes SET shot_version = ? WHERE id = ?").run(shotVersion, id);
}

export function nextQueuedTake(db: Db): QueuedTake | undefined {
  return db
    .prepare(
      `SELECT takes.id, shot_id AS shotId, scene_id AS sceneId, prompt, seed
       FROM takes JOIN shots ON shots.id = takes.shot_id
       WHERE status = 'queued' ORDER BY queue_position LIMIT 1`,
    )
    .get() as QueuedTake | undefined;
}

export interface WaitingTake {
  id: string;
  position: number;
}

/** In the order they will start. */
export function listWaitingTakes(db: Db): WaitingTake[] {
  return db
    .prepare(
      `SELECT id, queue_position AS position FROM takes
       WHERE status = 'queued' ORDER BY queue_position`,
    )
    .all() as WaitingTake[];
}

export function setQueuePosition(db: Db, id: string, position: number): void {
  db.prepare("UPDATE takes SET queue_position = ? WHERE id = ?").run(position, id);
}

export function startTake(db: Db, id: string): void {
  db.prepare(
    "UPDATE takes SET status = 'generating', started_at = ? WHERE id = ? AND status = 'queued'",
  ).run(now(), id);
}

/** Returns false when the take no longer waits for a result, for example it was deleted. */
export function completeTake(db: Db, id: string, imageUrl: string): boolean {
  const { changes } = db
    .prepare(
      `UPDATE takes SET status = 'done', image_url = ?, finished_at = ?
       WHERE id = ? AND status = 'generating'`,
    )
    .run(imageUrl, now(), id);

  return changes === 1;
}

/** Also ends a take that could not be started. Returns false when the take is gone or ended. */
export function failTake(db: Db, id: string, code: TakeErrorCode, message: string): boolean {
  const { changes } = db
    .prepare(
      `UPDATE takes SET status = 'error', error = ?, error_code = ?, finished_at = ?
       WHERE id = ? AND status IN ('queued', 'generating')`,
    )
    .run(message, code, now(), id);

  return changes === 1;
}

/** Returns the ids of the shots that were edited after their interrupted take had started. */
export function requeueInterruptedTakes(db: Db): string[] {
  const outdatedShotIds = db
    .prepare(
      `SELECT shot_id FROM takes JOIN shots ON shots.id = takes.shot_id
       WHERE status = 'generating' AND shot_version <> version`,
    )
    .pluck()
    .all() as string[];

  db.prepare(
    "UPDATE takes SET status = 'queued', started_at = NULL WHERE status = 'generating'",
  ).run();

  return outdatedShotIds;
}

export function listQueue(db: Db): QueueItem[] {
  const rows = db
    .prepare(
      `SELECT takes.id AS takeId, shots.id AS shotId, shots.n AS shotN,
         scenes.id AS sceneId, scenes.title AS sceneTitle, status, started_at AS startedAt
       FROM takes
       JOIN shots ON shots.id = takes.shot_id
       JOIN scenes ON scenes.id = shots.scene_id
       WHERE status IN ('queued', 'generating')
       ORDER BY status = 'generating' DESC, queue_position`,
    )
    .all();

  return z.array(queueItemSchema).parse(rows);
}
