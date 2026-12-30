import type { SceneListItem } from "@storyboard/shared";
import { Archive, ArchiveRestore, CircleAlert, Ellipsis, FilePen, LoaderCircle, Trash2 } from "lucide-react";
import { useRef } from "react";
import { cn } from "../lib/cn.ts";
import { scenePath } from "../lib/route.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/menu.tsx";
import { NavLink } from "./NavLink.tsx";

export type RowAction = "newVersion" | "archive" | "restore" | "delete";

interface SceneRowProps {
  scene: SceneListItem;
  isCurrent: boolean;
  motion: "entering" | "leaving" | null;
  menu: MenuState;
  onAction: (action: RowAction) => void;
  onNavigate: (() => void) | undefined;
}

export interface MenuState {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  boundary: Element | null;
}

const hoursAndMinutes = new Intl.DateTimeFormat("uk", { hour: "2-digit", minute: "2-digit" });

export function SceneRow({ scene, isCurrent, motion, menu, onAction, onNavigate }: SceneRowProps) {
  // Tells apart scenes with the same title.
  const created = TEXTS.scenes.createdAt(hoursAndMinutes.format(new Date(scene.createdAt)));

  return (
    <li
      className={cn(
        "flex items-center rounded-md pr-1 transition-colors",
        isCurrent && "bg-accent",
        motion === "entering" && "fade-in",
        motion === "leaving" && "fade-out",
      )}
      inert={motion === "leaving"}
    >
      <NavLink
        aria-description={created}
        className="min-w-0 flex-1 pl-[30px] max-[560px]:min-h-11"
        data-scene={scene.id}
        isCurrent={isCurrent}
        onNavigate={onNavigate}
        title={`${scene.title}\n${created}`}
        to={scenePath(scene.id)}
      >
        <span className="mr-auto truncate">{scene.title}</span>
        <SceneState scene={scene} />
      </NavLink>
      <SceneMenu menu={menu} onAction={onAction} scene={scene} />
    </li>
  );
}

function SceneState({ scene: { breakdownStatus, progress } }: { scene: SceneListItem }) {
  const { approved, total } = progress;

  if (breakdownStatus === "processing") {
    return (
      <LoaderCircle
        aria-label={TEXTS.scenes.splitting}
        className="size-4 shrink-0 animate-spin text-busy"
        role="img"
      />
    );
  }
  if (breakdownStatus === "failed") {
    return (
      <CircleAlert
        aria-label={TEXTS.scenes.failed}
        className="size-4 shrink-0 text-destructive"
        role="img"
      />
    );
  }
  if (total === 0) return null;

  return (
    <span
      aria-label={TEXTS.progress(approved, total)}
      className={cn(
        "mono shrink-0 text-xs text-muted-foreground transition-colors",
        approved === total && "text-approved",
      )}
      role="img"
    >
      {approved}/{total}
    </span>
  );
}

function SceneMenu({ scene, menu, onAction }: Pick<SceneRowProps, "scene" | "menu" | "onAction">) {
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = useRef<RowAction | null>(null);
  const isArchived = scene.archivedAt !== null;
  const choose = (action: RowAction) => {
    chosen.current = action;
  };

  return (
    <Menu modal={false} onOpenChange={menu.onOpenChange} open={menu.isOpen}>
      <MenuTrigger asChild>
        <IconButton
          className="size-7 text-muted-foreground"
          label={TEXTS.scenes.actions(scene.title)}
          ref={trigger}
        >
          <Ellipsis aria-hidden />
        </IconButton>
      </MenuTrigger>
      <MenuContent
        collisionBoundary={menu.boundary}
        onCloseAutoFocus={(event) => {
          // The action comes last: it may move the focus further.
          event.preventDefault();
          const action = chosen.current;
          chosen.current = null;

          if (action || document.activeElement === document.body) {
            trigger.current?.focus({ preventScroll: true });
          }
          if (action) onAction(action);
        }}
      >
        <MenuItem onSelect={() => choose("newVersion")}>
          <FilePen aria-hidden />
          {TEXTS.scenes.newVersion}
        </MenuItem>
        <MenuItem onSelect={() => choose(isArchived ? "restore" : "archive")}>
          {isArchived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
          {isArchived ? TEXTS.scenes.restore : TEXTS.scenes.archive}
        </MenuItem>
        <MenuItem className="text-destructive" onSelect={() => choose("delete")}>
          <Trash2 aria-hidden />
          {TEXTS.scenes.delete}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
