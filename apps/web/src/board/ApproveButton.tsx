import type { ComponentProps } from "react";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import type { PictureStatus } from "./usePicture.ts";

interface ApproveButtonProps extends Omit<ComponentProps<typeof Button>, "onClick"> {
  status: PictureStatus;
  onApprove: () => void;
}

export function ApproveButton({ status, onApprove, ...props }: ApproveButtonProps) {
  const reason = status === "loaded" ? undefined : TEXTS.shot.cannotApprove[status];

  return (
    <Button
      {...props}
      aria-label={reason}
      disabled={status !== "loaded"}
      onClick={onApprove}
      title={reason}
    >
      {TEXTS.shot.approve}
    </Button>
  );
}
