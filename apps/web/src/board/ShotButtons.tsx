import type { ShotView, Take } from "@storyboard/shared";
import type { ShotAction } from "../store/shotActions.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { ApproveButton } from "./ApproveButton.tsx";
import { canApprove, generateLabel, type ShotStatus } from "./shotState.ts";
import type { PictureStatus } from "./usePicture.ts";

interface ShotButtonsProps {
  shot: ShotView;
  status: ShotStatus;
  shown: Take | undefined;
  pictureStatus: PictureStatus;
  onAction: (action: ShotAction) => void;
  onEdit: () => void;
}

/**
 * "Approve" is the last one: when it disappears, no other button comes under the pointer, so
 * the second click of a double click does nothing.
 */
export function ShotButtons({ shot, status, shown, pictureStatus, onAction, onEdit }: ShotButtonsProps) {
  const shotId = shot.id;
  const label = generateLabel(shot);

  return (
    <div className="@container flex min-h-9 gap-2 max-[560px]:min-h-11">
      {status === "fix" && (
        <Button className="ml-auto" onClick={onEdit} size="compact">
          {TEXTS.shot.fix}
        </Button>
      )}
      {label && (
        <Button
          className="shrink-0 px-2 text-xs tracking-tight @max-[230px]:px-1"
          onClick={() => onAction({ type: "generate", shotId })}
          variant={status === "error" ? "default" : "outline"}
        >
          {label}
        </Button>
      )}
      {shown && canApprove(shown, shot) && status !== "fix" && (
        <ApproveButton
          className="shrink-0 @max-[230px]:px-1 @max-[230px]:text-xs @max-[230px]:tracking-tight"
          onApprove={() => onAction({ type: "approve", shotId, takeId: shown.id })}
          size="compact"
          variant={status === "error" ? "outline" : "default"}
          status={pictureStatus}
        />
      )}
    </div>
  );
}
