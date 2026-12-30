import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { type ComponentProps, Fragment, type ReactNode, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "./button.tsx";

interface DialogProps {
  open: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  children: ReactNode;
}

/**
 * What the children remember is for one opening: they live on while the dialog is closed, so
 * without the key the next opening would start with the old choice.
 */
export function Dialog({ open, onOpenChange, children }: DialogProps) {
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening(opening + 1);
  }

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <Fragment key={opening}>{children}</Fragment>
    </DialogPrimitive.Root>
  );
}

/** Radix returns the focus only to its own trigger, and these dialogs are opened by code. */
function useReturnFocus(getNextFocus?: () => HTMLElement | null) {
  const opener = useRef<Element | null>(null);

  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement;

      // Otherwise the focus would go to the cross.
      const content = event.currentTarget instanceof Element ? event.currentTarget : null;
      const first = content?.querySelector<HTMLElement>("[data-autofocus]");
      if (!first) return;
      event.preventDefault();
      first.focus();
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();

      // After a page change the focus is already on the title of the new page.
      const isLost = document.activeElement === document.body;
      if (!isLost) return;

      const target = getNextFocus?.() ?? opener.current;
      if (target instanceof HTMLElement) target.focus();
    },
  };
}

function Overlay({ className, ...props }: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn("overlay fixed inset-0 z-40 bg-black/70", className)}
      {...props}
    />
  );
}

interface DialogContentProps extends ComponentProps<typeof DialogPrimitive.Content> {
  title: string;
  /** Escape, the cross or a press outside; `preventDefault` keeps the dialog open. */
  onCloseRequest?: (event: { preventDefault: () => void }) => void;
  /** Null when the focus goes back to the opener. */
  getNextFocus?: () => HTMLElement | null;
}

export function DialogContent(props: DialogContentProps) {
  const { title, children, className, onCloseRequest, getNextFocus, ...rest } = props;
  const returnFocus = useReturnFocus(getNextFocus);
  // The second click of a double click on the opener lands on the overlay and must not close it.
  const clicks = useRef(0);

  return (
    <DialogPrimitive.Portal>
      <Overlay
        className="grid justify-items-center overflow-auto px-4 py-10"
        onClickCapture={({ detail }) => {
          clicks.current = detail;
        }}
        // A press outside takes the focus away from the field, also when the dialog stays.
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) event.preventDefault();
        }}
      >
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={cn(
            "dialog w-full self-start rounded-xl border bg-card outline-none",
            className,
          )}
          onEscapeKeyDown={onCloseRequest}
          onPointerDownOutside={(event) => {
            if (clicks.current > 1) event.preventDefault();
            else onCloseRequest?.(event);
          }}
          {...returnFocus}
          {...rest}
        >
          <div className="node-title min-h-11 shrink-0 pr-2">
            <DialogPrimitive.Title className="mr-auto text-base font-semibold">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <IconButton label={TEXTS.close} onClick={onCloseRequest}>
                <X aria-hidden />
              </IconButton>
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </Overlay>
    </DialogPrimitive.Portal>
  );
}

/** A panel from the left edge, for narrow screens. */
export function DrawerContent({ title, children }: { title: string; children: ReactNode }) {
  const returnFocus = useReturnFocus();

  return (
    <DialogPrimitive.Portal>
      <Overlay />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        className="drawer fixed inset-y-0 left-0 z-50 w-70 border-r bg-background outline-none"
        {...returnFocus}
      >
        <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

interface AlertContentProps {
  title: string;
  text: string;
  /** The buttons; the first one gets the focus. */
  children: ReactNode;
  onEscapeKeyDown: () => void;
  /** Null when the focus goes back to the opener. */
  getNextFocus: () => HTMLElement | null;
}

export function AlertContent(props: AlertContentProps) {
  const { title, text, children, onEscapeKeyDown, getNextFocus } = props;
  const returnFocus = useReturnFocus(getNextFocus);

  return (
    <DialogPrimitive.Portal>
      <Overlay className="z-50 grid place-items-center overflow-auto p-4">
        <DialogPrimitive.Content
          className="dialog w-full max-w-110 rounded-xl border bg-card p-6 outline-none max-[560px]:p-5"
          onEscapeKeyDown={onEscapeKeyDown}
          role="alertdialog"
          {...returnFocus}
        >
          <DialogPrimitive.Title className="text-lg leading-6 font-semibold break-words">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-2 mb-6 text-muted-foreground">
            {text}
          </DialogPrimitive.Description>
          <div className="flex flex-wrap justify-end gap-2">{children}</div>
        </DialogPrimitive.Content>
      </Overlay>
    </DialogPrimitive.Portal>
  );
}
