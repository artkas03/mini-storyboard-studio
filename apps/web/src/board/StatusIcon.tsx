import { cn } from "../lib/cn.ts";
import type { ShotStatus } from "./shotState.ts";
import { STATUS_ICON } from "./statusIcons.ts";

export function StatusIcon({ status, className }: { status: ShotStatus; className?: string }) {
  const Icon = STATUS_ICON[status];

  return (
    <Icon
      aria-hidden
      className={cn(
        "size-4 shrink-0",
        status === "generating" && "animate-spin",
        status === "approved" && "text-approved",
        className,
      )}
    />
  );
}
