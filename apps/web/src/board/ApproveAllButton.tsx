import type { ApprovalPair } from "@storyboard/shared";
import { Check } from "lucide-react";
import { useApproveAll } from "../store/useApproveAll.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";

interface ApproveAllButtonProps {
  sceneId: string;
  approvals: ApprovalPair[];
}

export function ApproveAllButton({ sceneId, approvals }: ApproveAllButtonProps) {
  const { approve, isPending } = useApproveAll(sceneId);
  if (approvals.length === 0) return null;

  return (
    <Button
      aria-busy={isPending}
      // Not `disabled`: it would lose the focus.
      aria-disabled={isPending}
      aria-label={TEXTS.approveAll.label(approvals.length)}
      className="aria-disabled:cursor-progress aria-disabled:opacity-50"
      onClick={() => approve(approvals)}
      variant="outline"
    >
      <Check aria-hidden />
      {TEXTS.approveAll.button}
      <span className="mono text-xs">{approvals.length}</span>
    </Button>
  );
}
