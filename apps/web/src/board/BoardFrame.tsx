import type { CSSProperties, ReactNode } from "react";
import { useMeasured } from "../lib/useMeasured.ts";

/** The first row of the header. */
export const HEADER_ROW = "flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2";

interface BoardFrameProps {
  header: ReactNode;
  remarks?: ReactNode;
  queue: ReactNode;
  /** Cards. */
  children: ReactNode;
}

/** The places of the board; the waiting page has the same ones, so a ready scene moves nothing. */
export function BoardFrame({ header, remarks, queue, children }: BoardFrameProps) {
  const bar = useMeasured("offsetHeight");

  return (
    <div style={bar.size ? ({ "--bar": `${bar.size}px` } as CSSProperties) : undefined}>
      <header
        className="sticky top-0 z-10 border-b bg-background px-6 py-3 max-[560px]:px-3"
        ref={bar.ref}
      >
        {header}
      </header>
      {remarks}
      <div className="grid items-start gap-6 px-6 pt-6 pb-16 max-[560px]:px-3 tablet:grid-cols-[minmax(0,1fr)_264px]">
        <div className="board">
          <div className="board-grid">{children}</div>
        </div>
        {queue}
      </div>
    </div>
  );
}
