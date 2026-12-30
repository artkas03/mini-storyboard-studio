import type { Model } from "@storyboard/shared";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { AlertContent, Dialog } from "../ui/dialog.tsx";

interface DeleteModelDialogProps {
  model: Model | null;
  onClose: () => void;
  onDelete: (model: Model) => void;
  getNextFocus: () => HTMLElement | null;
}

export function DeleteModelDialog(props: DeleteModelDialogProps) {
  const { model, onClose, onDelete, getNextFocus } = props;

  return (
    <Dialog open={model !== null}>
      {model && (
        <AlertContent
          getNextFocus={getNextFocus}
          onEscapeKeyDown={onClose}
          text={TEXTS.models.deleteText}
          title={TEXTS.models.deleteTitle(model.title)}
        >
          <Button onClick={onClose} variant="outline">
            {TEXTS.models.cancel}
          </Button>
          <Button
            onClick={() => {
              onClose();
              onDelete(model);
            }}
            variant="destructive"
          >
            {TEXTS.models.confirmDelete}
          </Button>
        </AlertContent>
      )}
    </Dialog>
  );
}
