import { CircleAlert, CircleCheck, Info, type LucideIcon, X } from "lucide-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { TEXTS } from "../texts.ts";
import { Button, IconButton } from "../ui/button.tsx";
import { cn } from "./cn.ts";

type ToastKind = "success" | "info" | "error";

interface Toast {
  kind: ToastKind;
  text: ReactNode;
  /** News about the same thing replaces what was said about it before. */
  about?: string;
  action?: { label: string; run: () => void };
}

interface ShownToast extends Toast {
  id: number;
  /** Where the focus goes back to when the pressed button disappears. */
  opener: Element | null;
}

const MAX_SHOWN = 3;
const VISIBLE_MS = 5000;
const VISIBLE_WITH_ACTION_MS = 8000;

const LOOK: Record<ToastKind, { icon: LucideIcon; border: string; color: string }> = {
  success: { icon: CircleCheck, border: "border-approved/40", color: "text-approved" },
  info: { icon: Info, border: "border-busy/40", color: "text-busy" },
  error: { icon: CircleAlert, border: "border-destructive/40", color: "text-destructive" },
};

let shown: readonly ShownToast[] = [];
let lastId = 0;
const listeners = new Set<() => void>();

export function showToast(toast: Toast): void {
  lastId += 1;
  const others = shown.filter((other) => !isSameNews(other, toast));
  set([...others, { ...toast, id: lastId, opener: document.activeElement }].slice(-MAX_SHOWN));
}

/** The same words about two things are two pieces of news, each with its own action. */
const isSameNews = (a: Toast, b: Toast) =>
  a.about === b.about && (a.about !== undefined || (a.kind === b.kind && a.text === b.text));

function set(toasts: readonly ShownToast[]): void {
  shown = toasts;
  for (const listener of listeners) listener();
}

const isShown = ({ id }: ShownToast) => shown.some((toast) => toast.id === id);
const close = ({ id }: ShownToast) => set(shown.filter((toast) => toast.id !== id));

function closeByUser(toast: ShownToast): void {
  close(toast);
  if (toast.opener instanceof HTMLElement) toast.opener.focus({ preventScroll: true });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function Toaster() {
  const toasts = useSyncExternalStore(subscribe, () => shown);
  const cards = (isError: boolean) =>
    toasts
      .filter(({ kind }) => (kind === "error") === isError)
      .map((toast) => <ToastCard key={toast.id} toast={toast} />);

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-5 z-30 flex flex-col items-center gap-2">
      {cards(true)}
      {/* Always mounted: a region that appears together with its text is often not read. */}
      <div aria-atomic={false} className="flex flex-col items-center gap-2" role="status">
        {cards(false)}
      </div>
    </div>
  );
}

function ToastCard({ toast }: { toast: ShownToast }) {
  const { kind, text, action } = toast;
  const { icon: Icon, border, color } = LOOK[kind];
  const [isHovered, setHovered] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const stays = kind === "error" || isHovered || isFocused;

  useEffect(() => {
    if (stays) return;

    const timer = setTimeout(
      () => close(toast),
      toast.action ? VISIBLE_WITH_ACTION_MS : VISIBLE_MS,
    );
    return () => clearTimeout(timer);
  }, [stays, toast]);

  const act = () => {
    if (!action || !isShown(toast)) return;

    closeByUser(toast);
    action.run();
  };

  return (
    <div
      className={cn(
        "rise-in pointer-events-auto flex min-h-12 max-w-140 items-center gap-3 rounded-lg border bg-card py-1.5 pr-1.5 pl-4 shadow-xl",
        border,
      )}
      data-kind={kind}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      role={kind === "error" ? "alert" : undefined}
    >
      <Icon aria-hidden className={cn("size-5 shrink-0", color)} />
      <span className="mr-1 min-w-0">{text}</span>
      {action && (
        <Button className="shrink-0" onClick={act} size="sm" variant="outline">
          {action.label}
        </Button>
      )}
      <IconButton label={TEXTS.closeToast} onClick={() => closeByUser(toast)}>
        <X aria-hidden />
      </IconButton>
    </div>
  );
}
