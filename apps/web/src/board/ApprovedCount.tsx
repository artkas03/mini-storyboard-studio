import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { StatusIcon } from "./StatusIcon.tsx";

interface ApprovedCountProps {
  approved: number;
  total: number;
  word?: string;
  className?: string;
}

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
