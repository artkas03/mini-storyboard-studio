import type { MoveTake, Queue, QueueItem } from "@storyboard/shared";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { errorMessage, moveTake } from "../api.ts";
import { showToast } from "../lib/toast.tsx";
import { QUEUE, queueQuery } from "./queries.ts";
import { revisionOf, touch } from "./revisions.ts";

interface Move extends MoveTake {
  takeId: string;
}

const MOVE_KEY = ["moveTake"];

/** The queue as the server knows it, plus the moves still on their way. */
export function useQueue(): Queue | undefined {
  const { data } = useQuery(queueQuery);
  const pending = useMutationState<Move>({
    filters: { mutationKey: MOVE_KEY, status: "pending" },
    select: (mutation) => mutation.state.variables as Move,
  });

  return useMemo(() => data && pending.reduce(withMove, data), [data, pending]);
}

/** Moves go to the server one by one, in the order they were made. */
export function useMoveTake() {
  const client = useQueryClient();
  const reread = () => client.invalidateQueries({ queryKey: queueQuery.queryKey });

  return useMutation({
    mutationKey: MOVE_KEY,
    scope: { id: "queue" },
    mutationFn: async ({ takeId, afterTakeId }: Move) => {
      const before = revisionOf(QUEUE);
      const queue = await moveTake(takeId, { afterTakeId });

      // An event that came meanwhile may be older or newer than the answer.
      if (revisionOf(QUEUE) !== before) return reread();

      touch(QUEUE);
      client.setQueryData(queueQuery.queryKey, queue);
    },
    onError: (error) => {
      showToast({ kind: "error", text: errorMessage(error) });
      return reread();
    },
  });
}

export const isWaiting = (item: QueueItem) => item.status === "queued";

/** The same rule as on the server: after a take that no longer waits means first. */
export function withMove(queue: Queue, { takeId, afterTakeId }: Move): Queue {
  const waiting = queue.items.filter(isWaiting);
  const moved = waiting.find((item) => item.takeId === takeId);
  if (!moved) return queue;

  const others = waiting.filter((item) => item !== moved);
  const place = others.findIndex((item) => item.takeId === afterTakeId) + 1;

  return {
    items: [...queue.items.filter((item) => !isWaiting(item)), ...others.toSpliced(place, 0, moved)],
  };
}
