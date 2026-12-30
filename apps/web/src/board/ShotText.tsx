import { maxWords, type Settings, type ShotLine, type ShotView } from "@storyboard/shared";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { splitAtLimit } from "./shotState.ts";

interface ShotTextProps {
  shot: ShotView;
  nameOf: (characterId: string) => string;
  settings: Settings | undefined;
}

export function ShotText({ shot, nameOf, settings }: ShotTextProps) {
  return (
    <div className="shot-text">
      <p
        className={cn("text-[13px] leading-[19px]", shot.line ? "line-clamp-3" : "line-clamp-7")}
        title={shot.action}
      >
        {shot.action}
      </p>
      {shot.line && (
        <Line
          limit={settings && maxWords(shot.duration, settings.wordsPerSecond)}
          line={shot.line}
          shot={shot}
          speaker={nameOf(shot.line.speaker)}
        />
      )}
    </div>
  );
}

interface LineProps {
  shot: ShotView;
  line: ShotLine;
  speaker: string;
  limit: number | undefined;
}

function Line({ shot, line, speaker, limit }: LineProps) {
  const issue = shot.issues.find(({ code }) => code === "line_too_long");
  const [fits, extra] =
    issue && limit !== undefined ? splitAtLimit(line.text, limit) : [line.text, ""];

  return (
    <div className="border-t pt-2">
      <p className="mb-0.5 flex justify-between text-xs font-medium text-muted-foreground">
        {speaker}
        {issue && (
          <span
            aria-label={TEXTS.shot.tooLong(Number(issue.actual), Number(issue.limit), shot.duration)}
            className="mono text-destructive"
            role="img"
            title={TEXTS.shot.tooLong(Number(issue.actual), Number(issue.limit), shot.duration)}
          >
            {issue.actual}/{issue.limit}
          </span>
        )}
      </p>
      <p className="mono line-clamp-5 text-xs leading-[17px]" title={line.text}>
        {fits}
        {extra && (
          <span className="text-destructive underline underline-offset-3">{extra}</span>
        )}
      </p>
    </div>
  );
}
