import { UserPlus } from "lucide-react";
import { type Ref, useRef } from "react";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "../ui/menu.tsx";
import type { NamedId } from "./SceneCharacters.tsx";

interface AllCharactersProps {
  /** How many are not in the row. */
  hiddenCount: number;
  inScene: readonly NamedId[];
  others: readonly NamedId[];
  /** Null is for a new character. */
  onChoose: (id: string | null) => void;
  ref: Ref<HTMLButtonElement>;
}

export function AllCharacters(props: AllCharactersProps) {
  const { hiddenCount, inScene, others, onChoose, ref } = props;
  const label = TEXTS.character.all(hiddenCount);
  // The dialog takes the focus then, not the button.
  const isChosen = useRef(false);

  const choose = (id: string | null) => {
    isChosen.current = true;
    onChoose(id);
  };

  return (
    <Menu
      modal={false}
      onOpenChange={(isOpen) => {
        if (isOpen) isChosen.current = false;
      }}
    >
      <MenuTrigger asChild>
        <Button aria-label={label} ref={ref} size="sm" title={label} variant="outline">
          +{hiddenCount}
        </Button>
      </MenuTrigger>
      <MenuContent
        align="start"
        className="menu z-50 w-64 rounded-lg border bg-popover p-1 shadow-xl outline-none"
        onCloseAutoFocus={(event) => isChosen.current && event.preventDefault()}
      >
        <div className="max-h-[min(18rem,calc(var(--radix-dropdown-menu-content-available-height)-3.5rem))] overflow-y-auto">
          {inScene.map(({ id, name, isListed }) =>
            isListed ? (
              <MenuItem
                aria-label={TEXTS.character.edit(name)}
                key={id}
                onSelect={() => choose(id)}
                title={name}
              >
                <span className="truncate">{name}</span>
              </MenuItem>
            ) : (
              <div className="flex min-h-8 cursor-default items-center gap-2 px-2 text-[13px]" key={id}>
                <span className="truncate" title={name}>
                  {name}
                </span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {TEXTS.character.notListed}
                </span>
              </div>
            ),
          )}
          {others.length > 0 && <MenuLabel>{TEXTS.character.outside}</MenuLabel>}
          {others.map(({ id, name }) => (
            <MenuItem
              aria-label={TEXTS.character.editOutside(name)}
              className="text-muted-foreground"
              key={id}
              onSelect={() => choose(id)}
              title={name}
            >
              <span className="truncate">{name}</span>
            </MenuItem>
          ))}
        </div>
        <div className="mt-1 border-t pt-1">
          <MenuItem onSelect={() => choose(null)}>
            <UserPlus aria-hidden />
            {TEXTS.character.create}
          </MenuItem>
        </div>
      </MenuContent>
    </Menu>
  );
}
