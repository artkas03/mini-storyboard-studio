import type { ReactNode } from "react";
import { BoardFrame, HEADER_ROW } from "../board/BoardFrame.tsx";
import { QueueSkeleton } from "../board/QueuePanel.tsx";
import { StripSkeleton } from "../board/Strip.tsx";
import { cn } from "../lib/cn.ts";
import { Wires } from "../ui/Wires.tsx";

/**
 * As many as the sample scene has, so a usual page has its scrollbar from the start.
 * The first card is the scene.
 */
const CARDS = Array.from({ length: 13 }, (_, index) => index);

/** The board without a scene yet; the children are the first row of its header. */
export function BoardSkeleton({ children }: { children?: ReactNode }) {
  return (
    <BoardFrame
      header={
        <>
          <div className={cn(HEADER_ROW, "min-[1100px]:flex-nowrap")}>{children}</div>
          <StripSkeleton />
        </>
      }
      queue={<QueueSkeleton />}
    >
      {CARDS.map((card) => (
        <div aria-hidden className="node" key={card}>
          <Wires />
          <div className="node-title">
            <div className="h-3 w-18 rounded-xs bg-secondary" />
          </div>
          {card === 0 ? <div className="node-body" /> : <ShotSkeleton />}
        </div>
      ))}
    </BoardFrame>
  );
}

function ShotSkeleton() {
  return (
    <div className="shot-body">
      <div className="shot-picture" />
      <div className="shot-text pt-3">
        <div className="h-14 shrink-0 rounded-md bg-secondary" />
        <div className="h-18 shrink-0 rounded-md bg-secondary" />
      </div>
    </div>
  );
}
