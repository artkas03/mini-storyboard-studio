import type { LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";

interface IconTextProps {
  icon: LucideIcon;
  text: string;
  /** The full phrase behind the short text. */
  label: string;
  className?: string;
}

/** A short value with an icon in place of an explaining sentence. */
export function IconText({ icon: Icon, text, label, className }: IconTextProps) {
  return (
    <span
      aria-label={label}
      className={cn("mono inline-flex items-center gap-1.5 text-xs font-medium", className)}
      role="img"
      title={label}
    >
      <Icon aria-hidden className="size-3.5" />
      {text}
    </span>
  );
}
