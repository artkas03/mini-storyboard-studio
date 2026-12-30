import type { SceneListItem } from "@storyboard/shared";
import { LoaderCircle } from "lucide-react";
import { errorMessage } from "../api.ts";
import { useDeleteScene } from "../store/useSceneList.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { AlertContent, Dialog } from "../ui/dialog.tsx";

interface DeleteSceneDialogProps {
  scene: SceneListItem | null;
  onClose: () => void;
  onArchive: (scene: SceneListItem) => void;
  /** Called before the row disappears. */
  onDelete: (scene: SceneListItem) => void;
  /** Where the focus goes when the opener is gone. */
  getNextFocus: () => HTMLElement | null;
}

/** Stays open until the server has answered: a busy database may take seconds. */
export function DeleteSceneDialog({ scene, onClose, ...props }: DeleteSceneDialogProps) {
  return (
    <Dialog open={scene !== null}>
      {scene && <Content onClose={onClose} scene={scene} {...props} />}
    </Dialog>
  );
}

interface ContentProps extends DeleteSceneDialogProps {
  scene: SceneListItem;
}

function Content({ scene, onClose, onArchive, onDelete, getNextFocus }: ContentProps) {
  const deletion = useDeleteScene();
  const isBusy = deletion.isPending;

  return (
    <AlertContent
      getNextFocus={getNextFocus}
      onEscapeKeyDown={() => !isBusy && onClose()}
      text={TEXTS.scenes.deleteText}
      title={TEXTS.scenes.deleteTitle(scene.title)}
    >
      {deletion.error && (
        <p className="mr-auto basis-full pb-2 text-destructive-text" role="alert">
          {errorMessage(deletion.error)}
        </p>
      )}
      <Button className="max-[560px]:px-3" disabled={isBusy} onClick={onClose} variant="outline">
        {TEXTS.scenes.cancel}
      </Button>
      {scene.archivedAt === null && (
        <Button
          className="max-[560px]:px-3"
          disabled={isBusy}
          onClick={() => {
            onClose();
            onArchive(scene);
          }}
          variant="outline"
        >
          {TEXTS.scenes.archive}
        </Button>
      )}
      {/* Not `disabled`: it would lose the focus. */}
      <Button
        aria-busy={isBusy}
        aria-disabled={isBusy}
        className="relative aria-disabled:cursor-progress max-[560px]:px-3"
        onClick={() => {
          if (isBusy) return;
          onDelete(scene);
          deletion.mutate(scene.id, { onSuccess: onClose });
        }}
        variant="destructive"
      >
        <span className={isBusy ? "opacity-0" : undefined}>{TEXTS.scenes.delete}</span>
        {isBusy && <LoaderCircle aria-hidden className="absolute animate-spin" />}
      </Button>
    </AlertContent>
  );
}
