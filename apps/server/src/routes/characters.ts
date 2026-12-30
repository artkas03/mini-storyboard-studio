import {
  type Character,
  createCharacterSchema,
  updateCharacterSchema,
} from "@storyboard/shared";
import type { FastifyInstance } from "fastify";
import { createCharacter, updateCharacter } from "../characters/save.ts";
import type { Db } from "../db/open.ts";
import { HttpError, notFound, parseBody } from "../errors.ts";
import type { Changes } from "../events/changes.ts";
import { listCharacters } from "../repositories/characters.ts";

type IdParams = { Params: { id: string } };

export function characterRoutes(app: FastifyInstance, db: Db, changes: Changes): void {
  app.get("/api/characters", async (): Promise<Character[]> => listCharacters(db));

  app.post("/api/characters", async (request, reply): Promise<Character> => {
    const character = createCharacter(db, parseBody(createCharacterSchema, request.body));
    if (!character) throw nameTaken();
    changes.charactersUpdated();

    reply.code(201);
    return character;
  });

  app.patch<IdParams>("/api/characters/:id", async (request): Promise<Character> => {
    const edit = parseBody(updateCharacterSchema, request.body);

    const result = updateCharacter(db, request.params.id, edit);
    if (result.status === "not_found") throw notFound("Персонажа не знайдено");
    if (result.status === "name_taken") throw nameTaken();

    if (result.status === "saved") {
      changes.charactersUpdated();
      for (const shotId of result.changedShotIds) changes.shotUpdated(shotId);
    }

    return result.character;
  });
}

function nameTaken(): HttpError {
  const message = "Персонаж з таким іменем уже є";
  return new HttpError(409, { code: "conflict", message, fields: { name: message } });
}
