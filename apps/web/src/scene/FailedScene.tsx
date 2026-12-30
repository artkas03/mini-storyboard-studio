import type { Scene } from "@storyboard/shared";
import { useState } from "react";
import { errorMessage } from "../api.ts";
import { useRetryBreakdown } from "../store/useSceneData.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { PageTitle } from "../ui/PageTitle.tsx";
import { KeyHelp, SceneAlert } from "./SceneAlert.tsx";
import { SceneForm } from "./SceneForm.tsx";

export function FailedScene({ scene }: { scene: Scene }) {
  const retry = useRetryBreakdown(scene.id);
  const code = scene.breakdownErrorCode;
  const [text, setText] = useState(scene.sourceText);
  const isTextChanged = text.trim() !== scene.sourceText.trim();
  const needsKey = code === "missing_key" || code === "invalid_key";

  return (
    <main className="mx-auto max-w-[1180px] px-6 pt-8 pb-16 max-[560px]:px-3">
      <PageTitle className="mb-5 truncate">{scene.title}</PageTitle>
      <SceneAlert
        action={
          <Button
            disabled={retry.isPending || isTextChanged}
            onClick={() => retry.mutate()}
            title={isTextChanged ? TEXTS.failure.textChanged : undefined}
          >
            {TEXTS.tryAgain}
          </Button>
        }
        title={TEXTS.failure.title(code)}
      >
        {needsKey ? <KeyHelp isWrong={code === "invalid_key"} /> : <p>{scene.breakdownError ?? TEXTS.failure.unknown}</p>}
        {retry.isError && <p>{errorMessage(retry.error)}</p>}
      </SceneAlert>
      <SceneForm
        isAlreadySent={!isTextChanged}
        onChange={setText}
        savedText={scene.sourceText}
        text={text}
      />
    </main>
  );
}
