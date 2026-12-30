import type { Character } from "@storyboard/shared";
import { Pencil, UserPlus, Users } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { AllCharacters } from "./AllCharacters.tsx";
import { CharacterDialog, type CharacterTarget } from "./CharacterDialog.tsx";

const MAX_SHOWN = 3;
/** A name up to this length is never cut. */
const SHORT_NAME = 8;

export interface NamedId {
  id: string;
  name: string;
  /** False for someone the AI made up: there is nothing to edit yet. */
  isListed: boolean;
  isInScene: boolean;
}

interface SceneCharactersProps {
  /** Ids from the shots of the scene; the AI may name someone who is not in the list. */
  idsInScene: readonly string[];
  characters: readonly Character[];
}

/** One line: the characters of the scene, then the others. Who does not fit is in the full list. */
export function SceneCharacters({ idsInScene, characters }: SceneCharactersProps) {
  const [target, setTarget] = useState<CharacterTarget | null>(null);
  const isFromList = useRef(false);
  const more = useRef<HTMLButtonElement>(null);

  const inScene = idsInScene.map((id): NamedId => {
    const name = characters.find((character) => character.id === id)?.name;
    return { id, name: name ?? id, isListed: name !== undefined, isInScene: true };
  });
  const others = characters
    .filter(({ id }) => !idsInScene.includes(id))
    .map(({ id, name }): NamedId => ({ id, name, isListed: true, isInScene: false }));
  const everyone = [...inScene, ...others];
  const shown = everyone.slice(0, MAX_SHOWN);
  const hiddenCount = everyone.length - shown.length;

  const open = (id: string | null, fromList: boolean) => {
    isFromList.current = fromList;
    setTarget({ id });
  };

  return (
    <div className="flex shrink-0 items-center gap-2 border-t py-2 pr-2 pl-4">
      <span
        aria-label={TEXTS.newScene.characters}
        className="shrink-0"
        role="img"
        title={TEXTS.newScene.characters}
      >
        <Users aria-hidden className="size-4 text-muted-foreground" />
      </span>
      {shown.length === 0 && (
        <p className="truncate px-2 text-muted-foreground">{TEXTS.character.noneInShots}</p>
      )}
      {shown.length > 0 && (
        <ul className="flex min-w-0">
          {shown.map((character) => (
            <li
              className="flex min-w-0 items-center"
              key={character.id}
              // Long names give way first.
              style={{ flexShrink: Math.max(0, character.name.length - SHORT_NAME) }}
            >
              <CharacterName character={character} onEdit={() => open(character.id, false)} />
            </li>
          ))}
        </ul>
      )}
      {hiddenCount > 0 && (
        <AllCharacters
          hiddenCount={hiddenCount}
          inScene={inScene}
          onChoose={(id) => open(id, true)}
          others={others}
          ref={more}
        />
      )}
      <IconButton
        className="ml-auto"
        label={TEXTS.character.create}
        onClick={() => open(null, false)}
      >
        <UserPlus aria-hidden />
      </IconButton>
      <CharacterDialog
        getNextFocus={() => (isFromList.current ? more.current : null)}
        isInSplitScene
        onClose={() => setTarget(null)}
        target={target}
      />
    </div>
  );
}

function CharacterName({ character, onEdit }: { character: NamedId; onEdit: () => void }) {
  const { name, isListed, isInScene } = character;
  if (!isListed) {
    return (
      <span className="truncate px-2" title={`${name}, ${TEXTS.character.notListed}`}>
        {name}
      </span>
    );
  }

  const label = isInScene ? TEXTS.character.edit(name) : TEXTS.character.editOutside(name);
  return (
    <button
      aria-label={label}
      className="group flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 transition-colors -outline-offset-2 hover:bg-accent"
      onClick={onEdit}
      title={label}
      type="button"
    >
      <span className={cn("truncate", !isInScene && "text-muted-foreground")}>{name}</span>
      <Pencil
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}
