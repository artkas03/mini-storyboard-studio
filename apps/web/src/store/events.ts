import type { ServerEvent } from "@storyboard/shared";
import type { QueryClient } from "@tanstack/react-query";
import {
  CHARACTERS,
  charactersQuery,
  putShot,
  QUEUE,
  queueQuery,
  sceneKey,
  sceneQuery,
} from "./queries.ts";
import { touch } from "./revisions.ts";
import { changeLists } from "./sceneList.ts";
import { forgetScene } from "./useSceneList.ts";

type SceneUpdated = Extract<ServerEvent, { type: "scene.updated" }>["data"];

export function applyEvent(client: QueryClient, event: ServerEvent): void {
  switch (event.type) {
    case "shot.updated":
      putShot(client, event.data.shot);
      changeLists(client, { type: "progress", ...event.data });
      return;

    case "scene.updated":
      updateScene(client, event.data);
      changeLists(client, { type: "put", ...event.data });
      return;

    case "queue.updated":
      touch(QUEUE);
      client.setQueryData(queueQuery.queryKey, event.data);
      return;

    case "characters.updated":
      touch(CHARACTERS);
      client.setQueryData(charactersQuery.queryKey, event.data.characters);
      return;

    case "scene.deleted":
      touch(sceneKey(event.data.sceneId));
      forgetScene(client, event.data.sceneId);
      changeLists(client, { type: "remove", ...event.data });
  }
}

function updateScene(client: QueryClient, { sceneId, scene }: SceneUpdated): void {
  touch(sceneKey(sceneId));

  const { queryKey } = sceneQuery(sceneId);
  const cached = client.getQueryData(queryKey);
  if (!cached) return;

  // The event has no shots, so writing it now would show an empty board for a moment.
  if (scene.breakdownStatus === "ready" && cached.scene.breakdownStatus !== "ready") {
    void client.invalidateQueries({ queryKey });
    return;
  }

  client.setQueryData(queryKey, { ...cached, scene });
}
