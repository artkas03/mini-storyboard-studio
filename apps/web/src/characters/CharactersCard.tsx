import type { Character } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { charactersQuery } from "../store/queries.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { Wires } from "../ui/Wires.tsx";
import { CharacterDialog, type CharacterTarget } from "./CharacterDialog.tsx";

export function CharactersCard() {
  const { data: characters = [] } = useQuery(charactersQuery);
  const [target, setTarget] = useState<CharacterTarget | null>(null);

  return (
    <aside className="node flex-[1_1_280px]">
      <span className="hidden tablet:block">
        <Wires from={false} />
      </span>
      <div className="node-title">
        <h2 className="text-sm font-semibold">{TEXTS.newScene.characters}</h2>
      </div>
      <div className="p-2">
        <Button
          className="w-full justify-start"
          onClick={() => setTarget({ id: null })}
          size="sm"
          variant="ghost"
        >
          <Plus aria-hidden />
          {TEXTS.character.create}
        </Button>
      </div>
      <ul className="divide-y *:first:border-t">
        {characters.map((character) => (
          <li key={character.id}>
            <CharacterRow character={character} onEdit={() => setTarget({ id: character.id })} />
          </li>
        ))}
      </ul>
      <CharacterDialog onClose={() => setTarget(null)} target={target} />
    </aside>
  );
}

function CharacterRow({ character, onEdit }: { character: Character; onEdit: () => void }) {
  const { name, look, outfit } = character;

  return (
    <button
      aria-label={TEXTS.character.edit(name)}
      className="group relative block w-full px-4 py-3 text-left break-words transition-colors -outline-offset-2 hover:bg-accent/60"
      onClick={onEdit}
      type="button"
    >
      <strong className="block pr-6 font-semibold">{name}</strong>
      <span className="mt-0.5 block text-muted-foreground">{look}</span>
      <span className="block text-muted-foreground">{outfit}</span>
      <Pencil
        aria-hidden
        className="absolute top-3.5 right-4 size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}
