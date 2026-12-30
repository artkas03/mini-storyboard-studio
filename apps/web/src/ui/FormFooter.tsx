import { TEXTS } from "../texts.ts";
import { Button } from "./button.tsx";

interface FormFooterProps {
  /** What went wrong with the form as a whole. */
  error: string | null;
  /** What saving will also do. */
  note?: string | false | null;
  /** Something in the form has to be corrected first. */
  isBlocked?: boolean;
  isBusy: boolean;
  submitLabel?: string;
  onCancel: () => void;
}

/** Keeps its height with any message, so the buttons stay under the pointer. */
export function FormFooter(props: FormFooterProps) {
  const { error, note, isBlocked, isBusy, submitLabel = TEXTS.edit.save, onCancel } = props;

  return (
    <div className="flex h-15 shrink-0 items-center gap-2 border-t px-6">
      <div className="mr-auto line-clamp-2 text-sm leading-5" title={error ?? undefined}>
        {error ? (
          <p className="text-destructive-text" role="alert">
            {error}
          </p>
        ) : (
          <p role="status">
            {note}
          </p>
        )}
      </div>
      <Button onClick={onCancel} variant="outline">
        {TEXTS.edit.cancel}
      </Button>
      {/* While busy not `disabled`: it would lose the focus. */}
      <Button
        aria-busy={isBusy}
        aria-disabled={isBusy}
        className="aria-disabled:cursor-progress aria-disabled:opacity-50"
        disabled={isBlocked}
        type="submit"
      >
        {submitLabel}
      </Button>
    </div>
  );
}
