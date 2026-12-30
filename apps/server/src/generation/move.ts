import type { Db } from "../db/open.ts";
import { listWaitingTakes, setQueuePosition, takeExists } from "../repositories/takes.ts";

export type MoveResult = "moved" | "unchanged" | "not_found" | "not_waiting";

/** Puts a waiting take after another one, or first when that one no longer waits or is null. */
export function moveTake(db: Db, takeId: string, afterTakeId: string | null): MoveResult {
  if (!takeExists(db, takeId)) return "not_found";
  if (afterTakeId !== null && !takeExists(db, afterTakeId)) return "not_found";

  const waiting = listWaitingTakes(db);
  if (!waiting.some((take) => take.id === takeId)) return "not_waiting";

  const order = waiting.map((take) => take.id).filter((id) => id !== takeId);
  // Without the other take the index is -1, so the moved one becomes the first.
  order.splice(order.findIndex((id) => id === afterTakeId) + 1, 0, takeId);
  if (order.every((id, index) => id === waiting[index]!.id)) return "unchanged";

  // The same positions are dealt out again, so all of them stay after the running takes.
  db.transaction(() => {
    order.forEach((id, index) => setQueuePosition(db, id, waiting[index]!.position));
  })();

  return "moved";
}
