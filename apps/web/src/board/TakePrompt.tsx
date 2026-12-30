import type { ShotView, Take } from "@storyboard/shared";
import { TEXTS } from "../texts.ts";
import { takeNumber } from "./shotState.ts";

export function TakePrompt({ shot, take }: { shot: ShotView; take: Take }) {
  return (
    <>
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">
        {TEXTS.takes.prompt(takeNumber(shot, take))}
      </h3>
      <p className="break-words whitespace-pre-wrap">{take.prompt}</p>
    </>
  );
}
