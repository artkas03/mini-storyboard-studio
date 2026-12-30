import { TEXTS } from "../texts.ts";
import { Button } from "./button.tsx";
import { AlertContent, Dialog } from "./dialog.tsx";

interface DiscardDialogProps {
  isOpen: boolean;
  onStay: () => void;
  onDiscard: () => void;
}

/** Asks before typed text is lost. */
export function DiscardDialog({ isOpen, onStay, onDiscard }: DiscardDialogProps) {
  const { title, text, stay, leave } = TEXTS.discard;

  return (
    <Dialog open={isOpen}>
      <AlertContent getNextFocus={() => null} onEscapeKeyDown={onStay} text={text} title={title}>
        <Button onClick={onStay} variant="outline">
          {stay}
        </Button>
        <Button onClick={onDiscard} variant="destructive">
          {leave}
        </Button>
      </AlertContent>
    </Dialog>
  );
}
