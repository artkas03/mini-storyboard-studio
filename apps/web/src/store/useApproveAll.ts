import type { ApprovalPair, ApproveAllResult } from "@storyboard/shared";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { approveAll, errorMessage, undoApprovals } from "../api.ts";
import { showToast } from "../lib/toast.tsx";
import { TEXTS } from "../texts.ts";
import { sceneQuery } from "./queries.ts";

const KEY = ["approveAll"];

export function useApproveAll(sceneId: string) {
  const client = useQueryClient();

  const { mutate, isPending } = useMutation({
    mutationKey: KEY,
    mutationFn: async (approvals: ApprovalPair[]) => {
      const result = await approveAll(sceneId, approvals);
      await reread(client, sceneId);
      return result;
    },
    onSuccess: (result) => report(result, () => void undo(client, sceneId, result.approved)),
    onError: (error) => fail(client, sceneId, error),
  });

  return {
    isPending,
    approve: (approvals: ApprovalPair[]) => {
      // A second click may come before the first one is drawn.
      if (client.isMutating({ mutationKey: KEY }) === 0) mutate(approvals);
    },
  };
}

function report({ approved, skipped }: ApproveAllResult, onUndo: () => void): void {
  const { approvedAll, approvedSome, skipped: reasons, undo: label } = TEXTS.approveAll;
  if (approved.length === 0) {
    if (skipped[0]) showToast({ kind: "info", text: reasons[skipped[0].reason] });
    return;
  }

  showToast({
    kind: "success",
    text:
      skipped.length === 0
        ? approvedAll(approved.length)
        : approvedSome(approved.length, approved.length + skipped.length),
    // Two batches are two pieces of news, each with its own undo.
    about: approved.map(({ takeId }) => takeId).join(),
    action: { label, run: onUndo },
  });
}

/** Not a hook: it is called from a toast, which outlives the page of the scene. */
async function undo(client: QueryClient, sceneId: string, approvals: ApprovalPair[]) {
  try {
    await undoApprovals(sceneId, approvals);
    await reread(client, sceneId);
  } catch (error) {
    fail(client, sceneId, error);
  }
}

function fail(client: QueryClient, sceneId: string, error: unknown): void {
  showToast({ kind: "error", text: errorMessage(error) });
  void reread(client, sceneId);
}

const reread = (client: QueryClient, sceneId: string) =>
  client.invalidateQueries({ queryKey: sceneQuery(sceneId).queryKey });
