import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { StatusIcon } from "./StatusIcon.tsx";

interface ApprovedCountProps {
  approved: number;
  total: number;
  /** Follows the numbers. Without room it wraps, and the fixed height hides it whole. */
  word?: string;
  className?: string;
}

/** Has the mark of an approved shot, so the numbers need no legend. */
export function ApprovedCount({ approved, total, word, className }: ApprovedCountProps) {
  const label = TEXTS.progress(approved, total);

  return (
    <span
      aria-label={label}
      className={cn(
        "flex h-5 min-w-min flex-wrap items-center gap-x-1.5 overflow-hidden text-xs leading-5 font-medium whitespace-nowrap transition-colors",
        total > 0 && approved === total && "text-approved",
        className,
      )}
      role="img"
      title={label}
    >
      <span className="flex items-center gap-1.5">
        <StatusIcon status="approved" />
        <span className="mono">{`${approved}/${total}`}</span>
      </span>
      {word && <span>{word}</span>}
    </span>
  );
}
