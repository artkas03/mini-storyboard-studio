import type { Character, CreateCharacter, UpdateCharacter } from "@storyboard/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createCharacter, updateCharacter } from "../api.ts";
import { CHARACTERS, charactersQuery } from "./queries.ts";
import { revisionOf, touch } from "./revisions.ts";

export type CharacterChange =
  | { id: null; fields: CreateCharacter }
  | { id: string; fields: UpdateCharacter };

export function useSaveCharacter() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (change: CharacterChange) => {
      const before = revisionOf(CHARACTERS);
      const saved = await (change.id === null
        ? createCharacter(change.fields)
        : updateCharacter(change.id, change.fields));

      // An event that came meanwhile brought the whole list, with this character in it.
      if (revisionOf(CHARACTERS) === before) {
        touch(CHARACTERS);
        client.setQueryData(charactersQuery.queryKey, (list) => list && withCharacter(list, saved));
      }
      return saved;
    },
  });
}

function withCharacter(list: Character[], saved: Character): Character[] {
  return list.some(({ id }) => id === saved.id)
    ? list.map((character) => (character.id === saved.id ? saved : character))
    : [...list, saved];
}
