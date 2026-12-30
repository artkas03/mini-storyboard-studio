import { type ReactNode, useEffect, useRef, useState } from "react";
import { DialogContent } from "./dialog.tsx";
import { DiscardDialog } from "./DiscardDialog.tsx";

interface FormDialogProps {
  title: string;
  className?: string;
  /** Closing asks first while there is text to lose. */
  hasUnsavedText: boolean;
  /** Why the last try to save has failed; each new one moves the focus to its field. */
  failure: object | null;
  onClose: () => void;
  getNextFocus?: () => HTMLElement | null;
  /** `cancel` closes by the same rule as Escape, the cross and a press outside. */
  children: (cancel: () => void) => ReactNode;
}

export function FormDialog(props: FormDialogProps) {
  const { hasUnsavedText, failure, onClose, children, ...rest } = props;
  const [isAsking, setAsking] = useState(false);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (failure) content.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [failure]);

  return (
    <DialogContent
      {...rest}
      ref={content}
      onCloseRequest={(event) => {
        if (!hasUnsavedText) return;
        event.preventDefault();
        setAsking(true);
      }}
    >
      {children(() => (hasUnsavedText ? setAsking(true) : onClose()))}
      <DiscardDialog isOpen={isAsking} onDiscard={onClose} onStay={() => setAsking(false)} />
    </DialogContent>
  );
}
